// Platform owner actions (PRD AUTH-1, AUTH-9, §2). Metadata only: no lead contents.
// Every action is audit-logged.
import { randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import { runWithTenant, type TenantContext, withoutTenantScope } from '../../db/tenantContext.js';
import { AppError } from '../../utils/AppError.js';
import { durationToMs } from '../../utils/duration.js';
import { logger } from '../../utils/logger.js';
import { recordPlatformAudit } from '../audit/audit.service.js';
import { type AuthDeps, LOCKOUT_MS, MAX_FAILED_LOGINS } from '../auth/auth.config.js';
import type { AuthService, RequestMeta } from '../auth/auth.service.js';
import { Invite } from '../auth/invite.model.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { Session } from '../auth/session.model.js';
import { signPlatformAccessToken } from '../auth/tokens.js';
import { Tenant, type TenantDocument, type TenantStatus } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import { PlatformAdmin, type PlatformAdminDocument } from './platformAdmin.model.js';
import type { CreateTenantBody, ListTenantsQuery } from './platform.schemas.js';

const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
const accountLocked = () =>
  new AppError(423, 'ACCOUNT_LOCKED', 'Too many failed login attempts. Try again in 15 minutes.');
const notFound = () => new AppError(404, 'NOT_FOUND', 'Resource not found');

function systemContext(tenantId: Types.ObjectId): TenantContext {
  return { tenantId: tenantId.toString(), userId: null, role: 'system' };
}

export interface UserCounts {
  total: number;
  admins: number;
  agents: number;
  active: number;
  invited: number;
  deactivated: number;
}

export function tenantSummary(tenant: TenantDocument) {
  return {
    id: tenant.id,
    name: tenant.name,
    slug: tenant.slug,
    status: tenant.status,
    timezone: tenant.timezone,
    country: tenant.country,
    currency: tenant.currency,
    usage: tenant.usage,
    createdAt: tenant.createdAt,
    updatedAt: tenant.updatedAt,
  };
}

export function slugify(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/, '');
  return slug.length > 0 ? slug : 'business';
}

async function uniqueSlug(name: string): Promise<string> {
  const base = slugify(name);
  for (let n = 1; n <= 20; n += 1) {
    const candidate = n === 1 ? base : `${base}-${String(n)}`;
    if (!(await Tenant.exists({ slug: candidate }))) return candidate;
  }
  return `${base}-${randomBytes(3).toString('hex')}`;
}

function isDuplicateKey(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000
  );
}

/** Used by `npm run platform:create-admin`. Throws CONFLICT if the email is taken. */
export async function createPlatformAdmin(input: {
  email: string;
  name: string;
  password: string;
}): Promise<PlatformAdminDocument> {
  if (await PlatformAdmin.exists({ email: input.email })) {
    throw new AppError(409, 'CONFLICT', 'A platform admin with this email already exists');
  }
  return PlatformAdmin.create({
    email: input.email,
    name: input.name,
    passwordHash: await hashPassword(input.password),
  });
}

export type PlatformService = ReturnType<typeof createPlatformService>;

export function createPlatformService(deps: AuthDeps & { auth: AuthService }) {
  const { config, auth } = deps;
  const accessTtlSeconds = Math.floor(durationToMs(config.accessTokenTtl) / 1000);

  async function login(email: string, password: string, meta: RequestMeta) {
    const admin = await PlatformAdmin.findOne({ email }).select('+passwordHash');
    if (!admin) {
      await verifyPassword(password, null);
      throw invalidCredentials();
    }
    if (admin.lockUntil && admin.lockUntil.getTime() > Date.now()) throw accountLocked();

    if (!(await verifyPassword(password, admin.passwordHash))) {
      const updated = await PlatformAdmin.findOneAndUpdate(
        { _id: admin._id },
        { $inc: { failedLogins: 1 } },
        { returnDocument: 'after' },
      );
      if (updated && updated.failedLogins >= MAX_FAILED_LOGINS) {
        await PlatformAdmin.updateOne(
          { _id: admin._id },
          { $set: { failedLogins: 0, lockUntil: new Date(Date.now() + LOCKOUT_MS) } },
        );
        await recordPlatformAudit({
          adminId: admin.id,
          action: 'platform.lockout',
          tenantId: null,
          ip: meta.ip,
        });
        throw accountLocked();
      }
      throw invalidCredentials();
    }

    await PlatformAdmin.updateOne(
      { _id: admin._id },
      { $set: { failedLogins: 0, lockUntil: null, lastLoginAt: new Date() } },
    );
    await recordPlatformAudit({
      adminId: admin.id,
      action: 'platform.login',
      tenantId: null,
      ip: meta.ip,
    });
    admin.passwordHash = '';
    return {
      accessToken: signPlatformAccessToken(admin.id, config.platformTokenSecret, accessTtlSeconds),
      expiresIn: accessTtlSeconds,
      admin,
    };
  }

  async function listTenants(query: ListTenantsQuery) {
    const filter: { status: TenantStatus | { $ne: TenantStatus } } = {
      status: query.status ?? { $ne: 'deleted' },
    };
    const [total, tenants] = await Promise.all([
      Tenant.countDocuments(filter),
      Tenant.find(filter)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit),
    ]);

    const rows = await withoutTenantScope('platform: count users per tenant', () =>
      User.aggregate<{
        _id: { tenantId: Types.ObjectId; role: string; status: string };
        count: number;
      }>([
        { $match: { tenantId: { $in: tenants.map((t) => t._id) } } },
        {
          $group: {
            _id: { tenantId: '$tenantId', role: '$role', status: '$status' },
            count: { $sum: 1 },
          },
        },
      ]),
    );

    const counts = new Map<string, UserCounts>();
    for (const row of rows) {
      const key = row._id.tenantId.toString();
      const c = counts.get(key) ?? {
        total: 0,
        admins: 0,
        agents: 0,
        active: 0,
        invited: 0,
        deactivated: 0,
      };
      c.total += row.count;
      if (row._id.role === 'admin') c.admins += row.count;
      if (row._id.role === 'agent') c.agents += row.count;
      if (row._id.status === 'active') c.active += row.count;
      if (row._id.status === 'invited') c.invited += row.count;
      if (row._id.status === 'deactivated') c.deactivated += row.count;
      counts.set(key, c);
    }

    return {
      data: tenants.map((t) => ({
        ...tenantSummary(t),
        userCounts: counts.get(t.id) ?? {
          total: 0,
          admins: 0,
          agents: 0,
          active: 0,
          invited: 0,
          deactivated: 0,
        },
      })),
      pagination: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  /** Creates the business and its first admin (status 'invited'), then sends the invite. */
  async function createTenant(input: CreateTenantBody, adminId: string, ip: string | null) {
    const emailTaken = await withoutTenantScope('platform: check admin email is free', () =>
      User.exists({ email: input.adminEmail }),
    );
    if (emailTaken) throw new AppError(409, 'CONFLICT', 'A user with this email already exists');

    const tenant = await Tenant.create({
      name: input.name,
      slug: await uniqueSlug(input.name),
      timezone: input.timezone,
    });

    let created;
    try {
      created = await runWithTenant(systemContext(tenant._id), async () => {
        const admin = await User.create({
          name: input.adminName,
          email: input.adminEmail,
          role: 'admin',
          status: 'invited',
        });
        const { emailSent } = await auth.sendInvite({
          user: admin,
          tenantName: tenant.name,
          invitedBy: null,
        });
        return { admin, emailSent };
      });
    } catch (error) {
      // Standalone MongoDB (dev/test) has no transactions: undo by hand.
      await runWithTenant(systemContext(tenant._id), () =>
        Promise.all([User.deleteMany({}), Invite.deleteMany({})]),
      );
      await Tenant.deleteOne({ _id: tenant._id });
      if (isDuplicateKey(error)) {
        throw new AppError(409, 'CONFLICT', 'A user with this email already exists');
      }
      throw error;
    }

    await recordPlatformAudit({
      adminId,
      action: 'tenant.create',
      tenantId: tenant._id,
      target: { type: 'tenant', id: tenant._id },
      meta: { adminUserId: created.admin.id, inviteEmailSent: created.emailSent },
      ip,
    });

    return {
      tenant: tenantSummary(tenant),
      admin: {
        id: created.admin.id,
        name: created.admin.name,
        email: created.admin.email,
        role: created.admin.role,
        status: created.admin.status,
      },
      inviteEmailSent: created.emailSent,
    };
  }

  /** Suspend or reactivate. Suspending signs every user of the business out (AUTH-9). */
  async function updateTenantStatus(
    tenantId: string,
    status: 'active' | 'suspended',
    adminId: string,
    ip: string | null,
  ) {
    const tenant = await Tenant.findById(tenantId);
    if (!tenant || tenant.status === 'deleted') throw notFound();
    const previousStatus = tenant.status;
    if (previousStatus !== status) {
      tenant.status = status;
      await tenant.save();
    }

    let sessionsRevoked = 0;
    if (status === 'suspended') {
      const result = await runWithTenant(systemContext(tenant._id), () => Session.deleteMany({}));
      sessionsRevoked = result.deletedCount;
      logger.info('Tenant suspended; sessions revoked', {
        tenantId: tenant.id,
        sessionsRevoked,
      });
    }

    await recordPlatformAudit({
      adminId,
      action: status === 'suspended' ? 'tenant.suspend' : 'tenant.activate',
      tenantId: tenant._id,
      target: { type: 'tenant', id: tenant._id },
      meta: { previousStatus, sessionsRevoked },
      ip,
    });

    return { tenant: tenantSummary(tenant), sessionsRevoked };
  }

  return { login, listTenants, createTenant, updateTenantStatus };
}

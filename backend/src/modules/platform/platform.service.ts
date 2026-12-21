// Platform owner actions (PRD AUTH-1, AUTH-9, §2). Metadata only: no lead contents.
// Every action is audit-logged.
import { randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import { runWithTenant, type TenantContext, withoutTenantScope } from '../../db/tenantContext.js';
import { PURGE_AFTER_DAYS } from '../../jobs/purgeDeleted.js';
import { disconnectTenant } from '../../realtime/hub.js';
import { AppError } from '../../utils/AppError.js';
import { decryptSecret, encryptSecret } from '../../utils/secretBox.js';
import { generateTotpSecret, verifyTotp } from '../../utils/totp.js';
import { durationToMs } from '../../utils/duration.js';
import { logger } from '../../utils/logger.js';
import { recordPlatformAudit } from '../audit/audit.service.js';
import { type AuthDeps, LOCKOUT_MS, MAX_FAILED_LOGINS } from '../auth/auth.config.js';
import type { AuthService, RequestMeta } from '../auth/auth.service.js';
import { Invite } from '../auth/invite.model.js';
import { hashPassword, upgradeHashIfNeeded, verifyPassword } from '../auth/password.js';
import { Session } from '../auth/session.model.js';
import { signPlatformAccessToken } from '../auth/tokens.js';
import { Tenant, type TenantDocument, type TenantStatus } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import { PlatformAdmin, type PlatformAdminDocument } from './platformAdmin.model.js';
import { getSignupMode, setSignupMode, type SignupMode } from './platformSettings.model.js';
import { EmailVerification } from '../auth/emailVerification.model.js';
import { signupDecisionEmail } from '../../services/emailTemplates.js';
import { INDUSTRY_PRESETS } from '../tenants/industries.js';
import type { CreateTenantBody, ListTenantsQuery } from './platform.schemas.js';

const DAY_MS = 86_400_000;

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
    industry: tenant.industry,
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

export async function uniqueSlug(name: string): Promise<string> {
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
/**
 * Creates a platform owner with a new TOTP secret (PRD §8: MFA required). The plain secret is
 * returned once, for the owner's authenticator app; only the sealed form is stored.
 */
export async function createPlatformAdmin(input: {
  email: string;
  name: string;
  password: string;
  encryptionKey: string;
}): Promise<{ admin: PlatformAdminDocument; mfaSecret: string }> {
  if (await PlatformAdmin.exists({ email: input.email })) {
    throw new AppError(409, 'CONFLICT', 'A platform admin with this email already exists');
  }
  const mfaSecret = generateTotpSecret();
  const admin = await PlatformAdmin.create({
    email: input.email,
    name: input.name,
    passwordHash: await hashPassword(input.password),
    mfaSecret: encryptSecret(mfaSecret, input.encryptionKey),
  });
  return { admin, mfaSecret };
}

/** Gives an existing owner a new TOTP secret (lost phone, or set up before MFA existed). */
export async function resetPlatformMfa(email: string, encryptionKey: string): Promise<string> {
  const mfaSecret = generateTotpSecret();
  const result = await PlatformAdmin.updateOne(
    { email },
    { $set: { mfaSecret: encryptSecret(mfaSecret, encryptionKey), mfaLastStep: null } },
  );
  if (result.matchedCount === 0)
    throw new AppError(404, 'NOT_FOUND', 'No platform admin with this email');
  return mfaSecret;
}

export type PlatformService = ReturnType<typeof createPlatformService>;

export function createPlatformService(deps: AuthDeps & { auth: AuthService }) {
  const { config, auth } = deps;
  const accessTtlSeconds = Math.floor(durationToMs(config.accessTokenTtl) / 1000);

  /** Counts a failed attempt (wrong password or wrong code); locks after MAX_FAILED_LOGINS. */
  async function failedAttempt(admin: PlatformAdminDocument, meta: RequestMeta): Promise<never> {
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

  async function login(email: string, password: string, code: string, meta: RequestMeta) {
    const admin = await PlatformAdmin.findOne({ email }).select(
      '+passwordHash +mfaSecret +mfaLastStep',
    );
    if (!admin) {
      await verifyPassword(password, null);
      throw invalidCredentials();
    }
    if (admin.lockUntil && admin.lockUntil.getTime() > Date.now()) throw accountLocked();

    if (!(await verifyPassword(password, admin.passwordHash))) return failedAttempt(admin, meta);
    if (!admin.mfaSecret) {
      throw new AppError(
        403,
        'MFA_SETUP_REQUIRED',
        'Two-factor sign-in is not set up for this account. Run npm run platform:reset-mfa on the server.',
      );
    }
    let secret: string;
    try {
      secret = decryptSecret(admin.mfaSecret, config.encryptionKey);
    } catch {
      logger.error('Platform MFA secret could not be decrypted (wrong ENCRYPTION_KEY?)', {
        adminId: admin.id,
      });
      throw new AppError(500, 'INTERNAL_ERROR', 'Something went wrong');
    }
    const step = verifyTotp(secret, code, { lastUsedStep: admin.mfaLastStep ?? null });
    if (step === null) return failedAttempt(admin, meta);
    // Claim the step atomically: two requests with the same code can't both get in.
    const claimed = await PlatformAdmin.updateOne(
      { _id: admin._id, $or: [{ mfaLastStep: null }, { mfaLastStep: { $lt: step } }] },
      { $set: { mfaLastStep: step } },
    );
    if (claimed.modifiedCount !== 1) return failedAttempt(admin, meta);

    await PlatformAdmin.updateOne(
      { _id: admin._id },
      { $set: { failedLogins: 0, lockUntil: null, lastLoginAt: new Date() } },
    );
    // A bcrypt (or weaker Argon2id) hash becomes Argon2id now that the password is known.
    if (admin.passwordHash) {
      await upgradeHashIfNeeded(password, admin.passwordHash, async (oldHash, newHash) => {
        const result = await PlatformAdmin.updateOne(
          { _id: admin._id, passwordHash: oldHash },
          { $set: { passwordHash: newHash } },
        );
        return result.modifiedCount === 1;
      });
    }
    await recordPlatformAudit({
      adminId: admin.id,
      action: 'platform.login',
      tenantId: null,
      ip: meta.ip,
    });
    admin.passwordHash = '';
    admin.mfaSecret = null;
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

    // Self-serve signups: who signed up, for the approval queue (AUTH-10).
    const ownerIds = tenants.flatMap((t) => (t.signup?.ownerUserId ? [t.signup.ownerUserId] : []));
    const owners =
      ownerIds.length === 0
        ? []
        : await withoutTenantScope('platform: signup owners', () =>
            User.find({ _id: { $in: ownerIds } }).select('name email phone emailVerified'),
          );
    const ownerById = new Map(owners.map((o) => [o.id, o]));
    const signupOf = (t: TenantDocument) => {
      if (!t.signup) return null;
      const owner = ownerById.get(t.signup.ownerUserId.toString());
      return {
        emailVerified: t.signup.emailVerifiedAt !== null && t.signup.emailVerifiedAt !== undefined,
        decidedAt: t.signup.decidedAt ?? null,
        rejectionReason: t.signup.rejectionReason ?? null,
        owner: owner
          ? { name: owner.name, email: owner.email ?? null, phone: owner.phone ?? null }
          : null,
      };
    };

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
        signup: signupOf(t),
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

    const preset = INDUSTRY_PRESETS[input.industry];
    const tenant = await Tenant.create({
      name: input.name,
      slug: await uniqueSlug(input.name),
      timezone: input.timezone,
      industry: input.industry,
      settings: {
        leadSources: preset.leadSources,
        lostReasons: preset.lostReasons,
        dealValue: { enabled: true, label: preset.dealValueLabel },
      },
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

  /**
   * Suspend or reactivate. Suspending signs every user of the business out (AUTH-9).
   * Activating also restores a business its admin deleted (SET-4), until the purge job erases it
   * 30 days later; a deleted business cannot be suspended.
   */
  async function updateTenantStatus(
    tenantId: string,
    status: 'active' | 'suspended',
    adminId: string,
    ip: string | null,
  ) {
    const tenant = await Tenant.findById(tenantId);
    if (!tenant) throw notFound();
    const previousStatus = tenant.status;
    if (previousStatus === 'pending' || previousStatus === 'rejected') {
      throw new AppError(
        409,
        'CONFLICT',
        'This business signed up and is waiting for a decision. Approve or reject it instead.',
      );
    }
    if (previousStatus === 'deleted') {
      const deletedAt = tenant.deletedAt?.getTime() ?? 0;
      const restorable = status === 'active' && Date.now() - deletedAt < PURGE_AFTER_DAYS * DAY_MS;
      if (!restorable) throw notFound();
      tenant.deletedAt = null;
    }
    if (previousStatus !== status) {
      tenant.status = status;
      await tenant.save();
    }

    let sessionsRevoked = 0;
    if (status === 'suspended') {
      const result = await runWithTenant(systemContext(tenant._id), () => Session.deleteMany({}));
      sessionsRevoked = result.deletedCount;
      // Access is refused at once (tenantContext); live connections close at once too.
      disconnectTenant(tenant.id);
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

  /** The signup's owner, for the decision email. Null for businesses the owner created. */
  async function signupOwner(tenant: TenantDocument) {
    const ownerId = tenant.signup?.ownerUserId;
    if (!ownerId) return null;
    return runWithTenant(systemContext(tenant._id), () =>
      User.findById(ownerId).select('name email'),
    );
  }

  async function sendDecision(
    tenant: TenantDocument,
    approved: boolean,
    reason: string | null,
  ): Promise<boolean> {
    const owner = await signupOwner(tenant);
    if (!owner?.email) return false;
    try {
      await deps.mailer.send(
        signupDecisionEmail({
          to: owner.email,
          name: owner.name,
          businessName: tenant.name,
          approved,
          reason,
          loginLink: `${config.clientUrl}/login`,
        }),
      );
      return true;
    } catch (error) {
      logger.error('Signup decision email failed', {
        tenantId: tenant.id,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      return false;
    }
  }

  /**
   * AUTH-10: approve a business that signed up (or one rejected earlier). The owner must have
   * confirmed their email first. Emails the owner.
   */
  async function approveTenant(tenantId: string, adminId: string, ip: string | null) {
    const tenant = await Tenant.findById(tenantId);
    if (!tenant?.signup || (tenant.status !== 'pending' && tenant.status !== 'rejected')) {
      if (!tenant || tenant.status === 'deleted') throw notFound();
      throw new AppError(409, 'CONFLICT', 'This business is not waiting for approval');
    }
    if (!tenant.signup.emailVerifiedAt) {
      throw new AppError(
        409,
        'CONFLICT',
        "The owner hasn't confirmed their email yet. Approve once they have.",
      );
    }
    const previousStatus = tenant.status;
    tenant.status = 'active';
    tenant.set('signup.decidedAt', new Date());
    tenant.set('signup.rejectionReason', null);
    await tenant.save();
    const emailSent = await sendDecision(tenant, true, null);
    await recordPlatformAudit({
      adminId,
      action: 'tenant.approve',
      tenantId: tenant._id,
      target: { type: 'tenant', id: tenant._id },
      meta: { previousStatus, emailSent },
      ip,
    });
    return { tenant: tenantSummary(tenant), emailSent };
  }

  /** AUTH-10: reject a pending signup, with an optional reason for the owner. */
  async function rejectTenant(
    tenantId: string,
    reason: string | undefined,
    adminId: string,
    ip: string | null,
  ) {
    const tenant = await Tenant.findById(tenantId);
    if (!tenant || tenant.status === 'deleted') throw notFound();
    if (!tenant.signup || tenant.status !== 'pending') {
      throw new AppError(409, 'CONFLICT', 'This business is not waiting for approval');
    }
    const cleanReason = reason && reason.length > 0 ? reason : null;
    tenant.status = 'rejected';
    tenant.set('signup.decidedAt', new Date());
    tenant.set('signup.rejectionReason', cleanReason);
    await tenant.save();
    await runWithTenant(systemContext(tenant._id), () =>
      Promise.all([Session.deleteMany({}), EmailVerification.deleteMany({})]),
    );
    const emailSent = await sendDecision(tenant, false, cleanReason);
    await recordPlatformAudit({
      adminId,
      action: 'tenant.reject',
      tenantId: tenant._id,
      target: { type: 'tenant', id: tenant._id },
      // The reason itself is free text: kept on the tenant, not copied into the log.
      meta: { hasReason: cleanReason !== null, emailSent },
      ip,
    });
    return { tenant: tenantSummary(tenant), emailSent };
  }

  async function getSettings() {
    return { signupMode: await getSignupMode() };
  }

  async function updateSettings(mode: SignupMode, adminId: string, ip: string | null) {
    const previous = await getSignupMode();
    const signupMode = await setSignupMode(mode);
    await recordPlatformAudit({
      adminId,
      action: 'platform.settings_update',
      tenantId: null,
      meta: { signupMode: { from: previous, to: signupMode } },
      ip,
    });
    return { signupMode };
  }

  return {
    login,
    listTenants,
    createTenant,
    updateTenantStatus,
    approveTenant,
    rejectTenant,
    getSettings,
    updateSettings,
  };
}

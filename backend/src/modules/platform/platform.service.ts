// Platform owner actions (PRD AUTH-1, AUTH-9, §2). Metadata only: no lead contents.
// Every action is audit-logged.
import { randomBytes } from 'node:crypto';
import { Types } from 'mongoose';
import { runWithTenant, type TenantContext, withoutTenantScope } from '../../db/tenantContext.js';
import { afterCommit, inTransaction, isDuplicateKeyError } from '../../db/transaction.js';
import { PURGE_AFTER_DAYS } from '../../jobs/purgeDeleted.js';
import { disconnectTenant } from '../../realtime/hub.js';
import { AppError } from '../../utils/AppError.js';
import { decryptSecret, encryptSecret } from '../../utils/secretBox.js';
import { generateTotpSecret, verifyTotp } from '../../utils/totp.js';
import { durationToMs } from '../../utils/duration.js';
import { logger } from '../../utils/logger.js';
import { recordPlatformAudit, recordSystemAudit } from '../audit/audit.service.js';
import { type AuthDeps, LOCKOUT_MS, MAX_FAILED_LOGINS } from '../auth/auth.config.js';
import type { AuthService, IssuedInvite, RequestMeta } from '../auth/auth.service.js';
import { hashPassword, upgradeHashIfNeeded, verifyPassword } from '../auth/password.js';
import { Session } from '../auth/session.model.js';
import { signPlatformAccessToken } from '../auth/tokens.js';
import { Tenant, type TenantDocument } from '../tenants/tenant.model.js';
import { User, type UserDocument } from '../users/user.model.js';
import {
  PlatformAdmin,
  type PlatformAdminDocument,
  type PlatformAdminStatus,
} from './platformAdmin.model.js';
import { getSignupMode, setSignupMode, type SignupMode } from './platformSettings.model.js';
import { tenantAdmins } from './tenantAdmins.js';
import { describeInvitation } from '../auth/invitation.js';
import { EmailVerification } from '../auth/emailVerification.model.js';
import { signupDecisionEmail } from '../../services/emailTemplates.js';
import { INDUSTRY_PRESETS } from '../tenants/industries.js';
import type { CreateTenantBody, ListTenantsQuery } from './platform.schemas.js';

const DAY_MS = 86_400_000;
/** Shortest time between two invite emails to the same person. */
export const RESEND_COOLDOWN_MS = 60_000;
const MAX_SLUG_ATTEMPTS = 5;

const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
const accountLocked = () =>
  new AppError(423, 'ACCOUNT_LOCKED', 'Too many failed login attempts. Try again in 15 minutes.');
const alreadyAccepted = () =>
  new AppError(
    409,
    'CONFLICT',
    'This admin has already accepted their invite. If they can\'t sign in, they can use "Forgot password".',
  );
const notFound = () => new AppError(404, 'NOT_FOUND', 'Resource not found');
/** A decision on a signup that isn't waiting for it (any more), saying what it is now. */
function alreadyDecided(tenant: TenantDocument | null): AppError {
  const now =
    tenant?.signup && tenant.status !== 'deleted'
      ? {
          pending: 'This business is waiting for approval again. Review it before deciding.',
          active: 'This business has already been approved.',
          rejected: 'This business has already been rejected.',
          suspended: 'This business was approved and is now suspended.',
        }[tenant.status]
      : 'This business is not waiting for approval';
  return new AppError(409, 'CONFLICT', now);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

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
  const passwordHash = await hashPassword(input.password);
  const admin = await inTransaction(async () => {
    const created = await PlatformAdmin.create({
      email: input.email,
      name: input.name,
      passwordHash,
      mfaSecret: encryptSecret(mfaSecret, input.encryptionKey),
    });
    await recordSystemAudit({
      action: 'platform.admin_create',
      target: { type: 'platformAdmin', id: created._id },
    });
    return created;
  });
  return { admin, mfaSecret };
}

/**
 * Gives an existing owner a new TOTP secret (lost phone, or set up before MFA existed), and
 * signs them out everywhere.
 */
export async function resetPlatformMfa(email: string, encryptionKey: string): Promise<string> {
  const mfaSecret = generateTotpSecret();
  await inTransaction(async () => {
    const admin = await PlatformAdmin.findOneAndUpdate(
      { email },
      {
        $set: { mfaSecret: encryptSecret(mfaSecret, encryptionKey), mfaLastStep: null },
        $inc: { tokenVersion: 1 },
      },
    );
    if (!admin) throw new AppError(404, 'NOT_FOUND', 'No platform admin with this email');
    await recordSystemAudit({
      action: 'platform.mfa_reset',
      target: { type: 'platformAdmin', id: admin._id },
    });
  });
  return mfaSecret;
}

/**
 * Used by `npm run platform:set-status`. A deactivated owner can't sign in, and loses access
 * with their next request. The last active owner can't be deactivated: nobody could sign in.
 */
export async function setPlatformAdminStatus(
  email: string,
  status: PlatformAdminStatus,
): Promise<{ changed: boolean }> {
  return inTransaction(async () => {
    const admin = await PlatformAdmin.findOne({ email });
    if (!admin) throw new AppError(404, 'NOT_FOUND', 'No platform admin with this email');
    if (admin.status === status) return { changed: false };
    if (status === 'deactivated') {
      const others = { _id: { $ne: admin._id }, status: { $ne: 'deactivated' as const } };
      // A write, not a read: two owners deactivated at the same moment then conflict on it, and
      // the second one is checked again.
      const other = await PlatformAdmin.findOneAndUpdate(others, {
        $set: { updatedAt: new Date() },
      });
      if (!other) {
        throw new AppError(409, 'CONFLICT', 'This is the last active platform admin');
      }
    }
    // The version goes up too: tokens from before a deactivation stay dead after reactivation.
    await PlatformAdmin.updateOne(
      { _id: admin._id },
      { $set: { status }, $inc: { tokenVersion: 1 } },
    );
    await recordSystemAudit({
      action: status === 'active' ? 'platform.admin_activate' : 'platform.admin_deactivate',
      target: { type: 'platformAdmin', id: admin._id },
    });
    return { changed: true };
  });
}

export type PlatformService = ReturnType<typeof createPlatformService>;

export function createPlatformService(deps: AuthDeps & { auth: AuthService }) {
  const { config, auth } = deps;
  const accessTtlSeconds = Math.floor(durationToMs(config.accessTokenTtl) / 1000);

  /**
   * Counts and audits a refused sign-in; locks after MAX_FAILED_LOGINS, which also bounds how
   * many entries guessing can write. The answer never says which part was wrong.
   */
  async function failedAttempt(
    admin: PlatformAdminDocument,
    reason: 'password' | 'code' | 'deactivated',
    meta: RequestMeta,
  ): Promise<never> {
    const updated = await PlatformAdmin.findOneAndUpdate(
      { _id: admin._id },
      { $inc: { failedLogins: 1 } },
      { returnDocument: 'after' },
    );
    await recordPlatformAudit({
      adminId: admin.id,
      action: 'platform.login_failed',
      tenantId: null,
      meta: { reason },
      ip: meta.ip,
    });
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

    if (!(await verifyPassword(password, admin.passwordHash))) {
      return failedAttempt(admin, 'password', meta);
    }
    if (admin.status !== 'active') return failedAttempt(admin, 'deactivated', meta);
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
    if (step === null) return failedAttempt(admin, 'code', meta);
    // Claim the step atomically: two requests with the same code can't both get in.
    const claimed = await PlatformAdmin.updateOne(
      { _id: admin._id, $or: [{ mfaLastStep: null }, { mfaLastStep: { $lt: step } }] },
      { $set: { mfaLastStep: step } },
    );
    if (claimed.modifiedCount !== 1) return failedAttempt(admin, 'code', meta);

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
      // The version read before the checks above: anything that revoked tokens meanwhile (a new
      // authenticator key, deactivation) also stops this one.
      accessToken: signPlatformAccessToken(
        { adminId: admin.id, tokenVersion: admin.tokenVersion },
        config.platformTokenSecret,
        accessTtlSeconds,
      ),
      expiresIn: accessTtlSeconds,
      admin,
    };
  }

  /**
   * Ends every token this owner holds, on all their devices (platform sign-ins have no session
   * record of their own). Only from the version presented: a repeated or late logout can't end
   * a sign-in made since.
   */
  async function logout(adminId: string, tokenVersion: number, ip: string | null): Promise<void> {
    await inTransaction(async () => {
      const result = await PlatformAdmin.updateOne(
        // null matches accounts made before the field existed.
        { _id: adminId, tokenVersion: tokenVersion === 0 ? { $in: [0, null] } : tokenVersion },
        { $inc: { tokenVersion: 1 } },
      );
      if (result.modifiedCount === 0) return;
      await recordPlatformAudit({ adminId, action: 'platform.logout', tenantId: null, ip });
    });
  }

  /** What the platform owner sees of each business: metadata, user counts and its admins. */
  async function describeTenants(tenants: TenantDocument[]) {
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

    const admins = await tenantAdmins(tenants.map((t) => t._id));
    return tenants.map((t) => ({
      ...tenantSummary(t),
      signup: signupOf(t),
      admins: admins.get(t.id) ?? [],
      userCounts: counts.get(t.id) ?? {
        total: 0,
        admins: 0,
        agents: 0,
        active: 0,
        invited: 0,
        deactivated: 0,
      },
    }));
  }

  async function listTenants(query: ListTenantsQuery) {
    const pattern = query.search ? new RegExp(escapeRegex(query.search), 'i') : null;
    const filter = {
      status: query.status ?? { $ne: 'deleted' as const },
      ...(pattern && { $or: [{ name: pattern }, { slug: pattern }, { timezone: pattern }] }),
    };
    const [total, tenants] = await Promise.all([
      Tenant.countDocuments(filter),
      Tenant.find(filter)
        // _id: businesses created at the same moment keep one order across pages.
        .sort({ createdAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit),
    ]);

    return {
      data: await describeTenants(tenants),
      pagination: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  /** One business, as in listTenants. */
  async function getTenant(tenantId: string) {
    const tenant = await Tenant.findById(tenantId);
    if (!tenant || tenant.status === 'deleted') throw notFound();
    return (await describeTenants([tenant]))[0];
  }

  /**
   * 409 for a taken admin email. When it is this same business and admin, already created (a
   * retry after a lost response, a second click), says so and names the business.
   */
  async function adminEmailTaken(input: CreateTenantBody): Promise<AppError> {
    const user = await withoutTenantScope('platform: who has the admin email', () =>
      User.findOne({ email: input.adminEmail }).select('tenantId role'),
    );
    const tenant = user?.role === 'admin' ? await Tenant.findById(user.tenantId) : null;
    if (tenant && !tenant.signup && tenant.name.toLowerCase() === input.name.toLowerCase()) {
      return new AppError(
        409,
        'CONFLICT',
        `${tenant.name} was already created with this admin. Nothing was added; check its invitation in the business details.`,
        undefined,
        { existingTenantId: tenant.id },
      );
    }
    return new AppError(409, 'CONFLICT', 'A user with this email already exists');
  }

  /** The business, its first admin, their invite link and the audit entry: all or nothing. */
  function provision(input: CreateTenantBody, adminId: string, ip: string | null) {
    const preset = INDUSTRY_PRESETS[input.industry];
    return inTransaction(async () => {
      const taken = await withoutTenantScope('platform: check admin email is free', () =>
        User.exists({ email: input.adminEmail }),
      );
      if (taken) throw await adminEmailTaken(input);

      const tenant = await Tenant.create({
        name: input.name,
        slug: await uniqueSlug(input.name),
        timezone: input.timezone,
        country: input.country,
        currency: input.currency,
        industry: input.industry,
        settings: {
          leadSources: preset.leadSources,
          lostReasons: preset.lostReasons,
          dealValue: { enabled: true, label: preset.dealValueLabel },
        },
      });
      const issued = await runWithTenant(systemContext(tenant._id), async () => {
        const admin = await User.create({
          name: input.adminName,
          email: input.adminEmail,
          role: 'admin',
          status: 'invited',
        });
        return auth.issueInvite({ userId: admin._id, invitedBy: null });
      });
      if (!issued) throw new Error('A new admin could not be invited');
      await recordPlatformAudit({
        adminId,
        action: 'tenant.create',
        tenantId: tenant._id,
        target: { type: 'tenant', id: tenant._id },
        meta: { adminUserId: issued.userId.toString() },
        ip,
      });
      return { tenant, issued };
    });
  }

  /** provision(), starting over with another slug when a unique index says it was just taken. */
  async function provisionWithFreeSlug(
    input: CreateTenantBody,
    adminId: string,
    ip: string | null,
  ) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await provision(input, adminId, ip);
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        const { keyPattern } = error as { keyPattern?: Record<string, unknown> };
        if (keyPattern?.email !== undefined) throw await adminEmailTaken(input);
        if (keyPattern?.slug === undefined || attempt >= MAX_SLUG_ATTEMPTS) throw error;
      }
    }
  }

  /**
   * Emails an issued invite and audits the result. The email can't be part of the transaction,
   * and by now it has been sent (or not) whatever happens to the audit entry: a failure to
   * write that entry is logged and reported as auditRecorded: false, not as a failed request.
   */
  async function deliverAndAudit(
    tenant: TenantDocument,
    issued: IssuedInvite,
    adminId: string,
    ip: string | null,
  ) {
    const { emailSent, failureReason } = await runWithTenant(systemContext(tenant._id), () =>
      auth.deliverInvite(issued, tenant.name),
    );
    let auditRecorded = true;
    try {
      await recordPlatformAudit({
        adminId,
        action: 'tenant.invite_delivery',
        tenantId: tenant._id,
        target: { type: 'user', id: issued.userId },
        meta: { emailSent, ...(failureReason ? { failureReason } : {}) },
        ip,
      });
    } catch (error) {
      auditRecorded = false;
      logger.error('Audit entry for an invite delivery could not be written', {
        tenantId: tenant.id,
        userId: issued.userId.toString(),
        emailSent,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
    }
    // Built from what is known, not read back: the answer must not depend on another query.
    const invitation = {
      attemptAt: issued.attemptAt,
      expiresAt: issued.expiresAt,
      sentAt: emailSent ? new Date() : null,
      failureReason,
    };
    return {
      admin: {
        id: issued.userId.toString(),
        name: issued.name,
        email: issued.email,
        role: 'admin' as const,
        status: 'invited' as const,
        invitation: describeInvitation({ status: 'invited', invitation }),
      },
      inviteEmailSent: emailSent,
      auditRecorded,
    };
  }

  /**
   * Creates the business and its invited first admin in one transaction, then emails the
   * invite. A failed email leaves both in place, to be sent again with resendAdminInvite.
   */
  async function createTenant(input: CreateTenantBody, adminId: string, ip: string | null) {
    const { tenant, issued } = await provisionWithFreeSlug(input, adminId, ip);
    return {
      tenant: tenantSummary(tenant),
      ...(await deliverAndAudit(tenant, issued, adminId, ip)),
    };
  }

  /**
   * Sends an invited business admin a new link (72 h); the earlier one stops working. The user
   * must be an admin of that business: anything else is the same 404.
   */
  async function resendAdminInvite(
    tenantId: string,
    userId: string,
    adminId: string,
    ip: string | null,
  ) {
    const tenant = await Tenant.findById(tenantId);
    if (!tenant || tenant.status === 'deleted') throw notFound();
    const findAdmin = () =>
      User.findOne({ _id: userId, role: 'admin' }).select('email status +invitation');

    return runWithTenant(systemContext(tenant._id), async () => {
      const assertInvitable = (user: UserDocument | null) => {
        if (!user) throw notFound();
        if (user.status === 'active') throw alreadyAccepted();
        if (user.status !== 'invited' || !user.email) {
          throw new AppError(409, 'CONFLICT', "This account is deactivated and can't be invited.");
        }
      };
      assertInvitable(await findAdmin());
      if (tenant.status !== 'active') {
        throw new AppError(
          409,
          'CONFLICT',
          'This business is not active, so an invite link would not work. Activate it first.',
        );
      }

      const issued = await inTransaction(async () => {
        const result = await auth.issueInvite({
          userId: new Types.ObjectId(userId),
          invitedBy: null,
          cooldownMs: RESEND_COOLDOWN_MS,
        });
        // In the same transaction: no link is replaced without an entry saying who did it.
        if (result) {
          await recordPlatformAudit({
            adminId,
            action: 'tenant.invite_resend',
            tenantId: tenant._id,
            target: { type: 'user', id: result.userId },
            ip,
          });
        }
        return result;
      });
      if (!issued) {
        const user = await findAdmin();
        assertInvitable(user); // accepted or deactivated a moment ago
        const since = Date.now() - (user?.invitation?.attemptAt?.getTime() ?? 0);
        const seconds = Math.max(1, Math.ceil((RESEND_COOLDOWN_MS - since) / 1000));
        throw new AppError(
          429,
          'RATE_LIMIT_EXCEEDED',
          `An invite was just sent or tried. Wait ${String(seconds)} seconds, then try again.`,
        );
      }
      return deliverAndAudit(tenant, issued, adminId, ip);
    });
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
    // Together with its audit entry: a suspension must never go unrecorded.
    return inTransaction(async () => {
      const seen = await Tenant.findById(tenantId);
      if (!seen) throw notFound();
      const previousStatus = seen.status;
      if (previousStatus === 'pending' || previousStatus === 'rejected') {
        throw new AppError(
          409,
          'CONFLICT',
          'This business signed up and is waiting for a decision. Approve or reject it instead.',
        );
      }
      if (previousStatus === 'deleted') {
        const deletedAt = seen.deletedAt?.getTime() ?? 0;
        const restorable =
          status === 'active' && Date.now() - deletedAt < PURGE_AFTER_DAYS * DAY_MS;
        if (!restorable) throw notFound();
      }
      const tenant =
        previousStatus === status
          ? seen
          : await Tenant.findOneAndUpdate(
              { _id: seen._id, status: previousStatus },
              { $set: { status, deletedAt: null } },
              { returnDocument: 'after' },
            );
      if (!tenant)
        throw new AppError(409, 'CONFLICT', 'This business was just changed. Try again.');

      let sessionsRevoked = 0;
      if (status === 'suspended') {
        const result = await runWithTenant(systemContext(tenant._id), () => Session.deleteMany({}));
        sessionsRevoked = result.deletedCount;
        // Access is refused at once (tenantContext); live connections close at once too.
        await afterCommit(() => {
          disconnectTenant(tenant.id);
          logger.info('Tenant suspended; sessions revoked', {
            tenantId: tenant.id,
            sessionsRevoked,
          });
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
    });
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
    // The decision is already saved: nothing here, the lookup included, may make it look failed.
    try {
      const owner = await signupOwner(tenant);
      if (!owner?.email) return false;
      await deps.mailer.send(
        signupDecisionEmail({
          to: owner.email,
          name: owner.name,
          businessName: tenant.name,
          approved,
          reason,
          canStillVerify: !approved && !tenant.signup?.emailVerifiedAt,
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

  /** Emails the owner a decision that is already saved, then records whether the email went. */
  async function announceDecision(
    tenant: TenantDocument,
    decision: 'approved' | 'rejected',
    reason: string | null,
    adminId: string,
    ip: string | null,
  ) {
    const emailSent = await sendDecision(tenant, decision === 'approved', reason);
    try {
      await recordPlatformAudit({
        adminId,
        action: 'tenant.decision_delivery',
        tenantId: tenant._id,
        target: { type: 'tenant', id: tenant._id },
        meta: { decision, emailSent },
        ip,
      });
    } catch (error) {
      // The decision itself is saved and audited: don't report it as failed.
      logger.error('Decision email could not be audited', {
        tenantId: tenant.id,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
    }
    return { tenant: tenantSummary(tenant), emailSent };
  }

  /**
   * AUTH-10: approve a business that signed up (or one rejected earlier). The owner must have
   * confirmed their email first. Emails the owner.
   *
   * A rejected business may be approved, so an approval that races a rejection must not simply
   * run after it: it only applies to the status the platform owner saw (`expectedStatus`, or
   * else the status when the request arrived).
   */
  async function approveTenant(
    tenantId: string,
    expectedStatus: 'pending' | 'rejected' | undefined,
    adminId: string,
    ip: string | null,
  ) {
    const seen = await Tenant.findById(tenantId);
    if (!seen || seen.status === 'deleted') throw notFound();
    const previousStatus = expectedStatus ?? seen.status;
    if (
      !seen.signup ||
      seen.status !== previousStatus ||
      (previousStatus !== 'pending' && previousStatus !== 'rejected')
    ) {
      throw alreadyDecided(seen);
    }
    if (!seen.signup.emailVerifiedAt) {
      throw new AppError(
        409,
        'CONFLICT',
        "The owner hasn't confirmed their email yet. Approve once they have.",
      );
    }
    const tenant = await inTransaction(async () => {
      const updated = await Tenant.findOneAndUpdate(
        { _id: seen._id, status: previousStatus, 'signup.emailVerifiedAt': { $ne: null } },
        {
          $set: {
            status: 'active',
            'signup.decidedAt': new Date(),
            'signup.rejectionReason': null,
          },
        },
        { returnDocument: 'after' },
      );
      if (!updated) throw alreadyDecided(await Tenant.findById(seen._id));
      await recordPlatformAudit({
        adminId,
        action: 'tenant.approve',
        tenantId: updated._id,
        target: { type: 'tenant', id: updated._id },
        meta: { previousStatus },
        ip,
      });
      return updated;
    });
    return announceDecision(tenant, 'approved', null, adminId, ip);
  }

  /** AUTH-10: reject a pending signup, with an optional reason for the owner. */
  async function rejectTenant(
    tenantId: string,
    reason: string | undefined,
    adminId: string,
    ip: string | null,
  ) {
    const cleanReason = reason && reason.length > 0 ? reason : null;
    const tenant = await inTransaction(async () => {
      const updated = await Tenant.findOneAndUpdate(
        { _id: new Types.ObjectId(tenantId), status: 'pending', signup: { $ne: null } },
        {
          $set: {
            status: 'rejected',
            'signup.decidedAt': new Date(),
            'signup.rejectionReason': cleanReason,
          },
        },
        { returnDocument: 'after' },
      );
      if (!updated) {
        const current = await Tenant.findById(tenantId);
        if (!current || current.status === 'deleted') throw notFound();
        throw alreadyDecided(current);
      }
      await runWithTenant(systemContext(updated._id), async () => {
        await Session.deleteMany({});
        await EmailVerification.deleteMany({});
      });
      await recordPlatformAudit({
        adminId,
        action: 'tenant.reject',
        tenantId: updated._id,
        target: { type: 'tenant', id: updated._id },
        // The reason itself is free text: kept on the tenant, not copied into the log.
        meta: { hasReason: cleanReason !== null },
        ip,
      });
      return updated;
    });
    return announceDecision(tenant, 'rejected', cleanReason, adminId, ip);
  }

  async function getSettings() {
    return { signupMode: await getSignupMode() };
  }

  async function updateSettings(mode: SignupMode, adminId: string, ip: string | null) {
    return inTransaction(async () => {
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
    });
  }

  return {
    login,
    logout,
    listTenants,
    getTenant,
    createTenant,
    resendAdminInvite,
    updateTenantStatus,
    approveTenant,
    rejectTenant,
    getSettings,
    updateSettings,
  };
}

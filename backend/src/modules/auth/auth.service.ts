// Tenant-user authentication (PRD AUTH-2..AUTH-9).
//
// Cross-tenant lookups (by email or by token hash) run in withoutTenantScope with a reason;
// everything after the lookup runs in runWithTenant for the user's own tenant.
import { Types } from 'mongoose';
import { runWithTenant, type TenantContext, withoutTenantScope } from '../../db/tenantContext.js';
import { inTransaction } from '../../db/transaction.js';
import { disconnectSession, disconnectUser } from '../../realtime/hub.js';
import { inviteEmail, passwordResetEmail } from '../../services/emailTemplates.js';
import { AppError } from '../../utils/AppError.js';
import { assertTenantResource } from '../../utils/assertTenantResource.js';
import { durationToMs } from '../../utils/duration.js';
import { logger } from '../../utils/logger.js';
import { recordUserAudit } from '../audit/audit.service.js';
import { Tenant } from '../tenants/tenant.model.js';
import { toE164 } from '../../utils/phone.js';
import { type InviteFailure, User, type UserDocument } from '../users/user.model.js';
import type { UserRole } from '../users/user.roles.js';
import { type AuthDeps, LOCKOUT_MS, MAX_FAILED_LOGINS } from './auth.config.js';
import { inviteFailureReason } from './invitation.js';
import { Invite, INVITE_TTL_HOURS } from './invite.model.js';
import { hashPassword, upgradeHashIfNeeded, verifyPassword } from './password.js';
import { PASSWORD_RESET_TTL_MINUTES, PasswordReset } from './passwordReset.model.js';
import {
  MAX_GRACE_TOKENS,
  MAX_PREVIOUS_TOKEN_HASHES,
  REFRESH_GRACE_MS,
  Session,
  type SessionDocument,
} from './session.model.js';
import { generateToken, hashToken, signTenantAccessToken } from './tokens.js';
import { isDemoEmail, isDemoTenant } from '../demo/demoPolicy.js';

export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
}

/** The authenticated caller, from a verified tenant access token. */
export interface AuthContext {
  userId: string;
  tenantId: string;
  role: UserRole;
  sessionId: string;
  /** Set by tenantContext(): the business is a public demo (C8). Unset before it runs. */
  demo?: boolean;
}

export interface IssuedTokens {
  accessToken: string;
  /** Access token lifetime in seconds. */
  expiresIn: number;
  refreshToken: string;
}

export interface SessionView {
  id: string;
  userAgent: string | null;
  ip: string | null;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
  current: boolean;
}

// Generic messages: never say whether an email exists or which check failed.
const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email, phone or password');
const accountLocked = () =>
  new AppError(423, 'ACCOUNT_LOCKED', 'Too many failed login attempts. Try again in 15 minutes.');
const refreshInvalid = () =>
  new AppError(401, 'REFRESH_TOKEN_INVALID', 'Session expired. Please log in again.');
const tenantSuspended = () =>
  new AppError(403, 'TENANT_SUSPENDED', 'This business account is suspended. Contact support.');
const tenantPending = () =>
  new AppError(
    403,
    'TENANT_PENDING',
    'Your business is waiting for approval. We will email you when it is approved.',
  );
const tenantRejected = () =>
  new AppError(
    403,
    'TENANT_REJECTED',
    "This business wasn't approved. Check your email for details.",
  );
/** Same code as emailNotVerified: the login page then offers a new link. */
const rejectedUnverified = () =>
  new AppError(
    403,
    'EMAIL_NOT_VERIFIED',
    "This business wasn't approved, and its email was never confirmed. Confirm your email and we'll review it again.",
  );
const emailNotVerified = () =>
  new AppError(
    403,
    'EMAIL_NOT_VERIFIED',
    'Confirm your email first: open the link we sent you when you signed up.',
  );
const linkInvalid = () =>
  new AppError(400, 'INVALID_REQUEST', 'This link is invalid or has expired');

/** Email (has an @) or phone number → the query that finds its user; null when it's neither. */
export function loginLookup(identifier: string): { email: string } | { phone: string } | null {
  const value = identifier.trim();
  if (value.includes('@')) return { email: value.toLowerCase() };
  const phone = toE164(value, 'IN');
  return phone === null ? null : { phone };
}

function contextFor(user: { _id: Types.ObjectId; tenantId: Types.ObjectId; role: UserRole }) {
  return {
    tenantId: user.tenantId.toString(),
    userId: user._id.toString(),
    role: user.role,
  } satisfies TenantContext;
}

function systemContext(tenantId: Types.ObjectId, userId: Types.ObjectId | null): TenantContext {
  return { tenantId: tenantId.toString(), userId: userId?.toString() ?? null, role: 'system' };
}

/** A new invite link that has been saved but not emailed yet. Holds the raw token: never log it. */
export interface IssuedInvite {
  attemptId: Types.ObjectId;
  attemptAt: Date;
  expiresAt: Date;
  userId: Types.ObjectId;
  email: string;
  name: string;
  token: string;
}

export type AuthService = ReturnType<typeof createAuthService>;

export function createAuthService({ config, mailer }: AuthDeps) {
  const accessTtlSeconds = Math.floor(durationToMs(config.accessTokenTtl) / 1000);

  function signAccess(user: UserDocument, sessionId: string): string {
    return signTenantAccessToken(
      {
        sub: user._id.toString(),
        tenantId: user.tenantId.toString(),
        role: user.role,
        sid: sessionId,
      },
      config.accessTokenSecret,
      accessTtlSeconds,
    );
  }

  async function startSession(user: UserDocument, meta: RequestMeta): Promise<IssuedTokens> {
    const refreshToken = generateToken();
    const session = await runWithTenant(contextFor(user), () =>
      Session.create({
        userId: user._id,
        refreshTokenHash: hashToken(refreshToken),
        userAgent: meta.userAgent,
        ip: meta.ip,
        expiresAt: new Date(Date.now() + config.refreshTokenTtlMs),
      }),
    );
    return { accessToken: signAccess(user, session.id), expiresIn: accessTtlSeconds, refreshToken };
  }

  /** Counts a failed password; returns true when this failure locks the account. */
  async function registerFailedLogin(user: UserDocument): Promise<boolean> {
    return runWithTenant(contextFor(user), async () => {
      const updated = await User.findOneAndUpdate(
        { _id: user._id },
        { $inc: { failedLogins: 1 } },
        { returnDocument: 'after' },
      );
      if (!updated || updated.failedLogins < MAX_FAILED_LOGINS) return false;
      await User.updateOne(
        { _id: user._id },
        { $set: { failedLogins: 0, lockUntil: new Date(Date.now() + LOCKOUT_MS) } },
      );
      logger.warn('Account locked after failed logins', {
        userId: user._id.toString(),
        tenantId: user.tenantId.toString(),
      });
      return true;
    });
  }

  /**
   * A token rotated away less than REFRESH_GRACE_MS ago: rotate its session once more and hand
   * out a fresh token, rather than treating it as theft. Only the session's lineage moves on, so
   * a stale branch (a real thief's copy) still trips reuse detection once its grace has passed.
   * Compare-and-set on the current hash; 'busy' when other refreshes keep winning the race.
   * null when the token is not in any live grace list.
   */
  async function rotateWithinGrace(
    presentedHash: string,
    now: Date,
    rotation: (presented: string) => Record<string, unknown>,
  ): Promise<SessionDocument | null | 'busy'> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const current = await withoutTenantScope('refresh: find session by a token in grace', () =>
        Session.findOne({
          graceTokens: { $elemMatch: { hash: presentedHash, until: { $gt: now } } },
          expiresAt: { $gt: now },
        }).select('+refreshTokenHash'),
      );
      if (!current) return null;
      const currentHash = current.refreshTokenHash;
      const rotated = await withoutTenantScope('refresh: rotate session within grace', () =>
        Session.findOneAndUpdate(
          { _id: current._id, refreshTokenHash: currentHash, expiresAt: { $gt: now } },
          rotation(currentHash),
          { returnDocument: 'after' },
        ),
      );
      if (rotated) {
        logger.info('Refresh token reused within the grace window; session rotated again', {
          userId: rotated.userId.toString(),
          tenantId: rotated.tenantId.toString(),
        });
        return rotated;
      }
    }
    return 'busy';
  }

  /**
   * AUTH-2 / AUTH-11: log in with an email or a phone number. A phone without a +code is read
   * as Indian (+91); others type their +code. One generic error whichever part is wrong.
   */
  async function login(
    identifier: string,
    password: string,
    meta: RequestMeta,
  ): Promise<IssuedTokens & { user: UserDocument }> {
    const lookup = loginLookup(identifier);
    const user =
      lookup === null
        ? null
        : await withoutTenantScope('login: find user by email or phone', () =>
            User.findOne(lookup).select('+passwordHash'),
          );
    if (!user) {
      await verifyPassword(password, null); // same work as a real check
      throw invalidCredentials();
    }
    // A published demo login (C8) is shared and its password is public: a per-account lockout
    // would only let one visitor lock everyone else out. It isn't counted or locked; guessing
    // stays bounded by the per-IP sign-in limit. Every other account keeps AUTH-7's lockout.
    const publicDemo = isDemoEmail(user.email) && (await isDemoTenant(user.tenantId));
    if (!publicDemo && user.lockUntil && user.lockUntil.getTime() > Date.now()) {
      throw accountLocked();
    }

    const passwordOk = await verifyPassword(password, user.passwordHash);
    if (!passwordOk) {
      if (user.status === 'active' && !publicDemo && (await registerFailedLogin(user))) {
        throw accountLocked();
      }
      throw invalidCredentials();
    }
    if (user.status !== 'active') throw invalidCredentials();

    const tenant = await Tenant.findById(user.tenantId);
    if (!tenant || tenant.status === 'deleted') throw invalidCredentials();
    if (tenant.status === 'suspended') throw tenantSuspended();
    // Signed-up owners (AUTH-10): the password was right, so say what they're waiting for.
    if (tenant.status === 'pending')
      throw user.emailVerified ? tenantPending() : emailNotVerified();
    if (tenant.status === 'rejected')
      throw user.emailVerified || !tenant.signup?.ownerUserId.equals(user._id)
        ? tenantRejected()
        : rejectedUnverified();

    await runWithTenant(contextFor(user), () =>
      User.updateOne({ _id: user._id }, { $set: { failedLogins: 0, lockUntil: null } }),
    );
    // Sign-in is the only moment the password is known: a bcrypt (or weaker Argon2id) hash is
    // replaced with Argon2id here. Compare-and-swap on the old hash (see upgradeHashIfNeeded).
    if (user.passwordHash) {
      await upgradeHashIfNeeded(password, user.passwordHash, (oldHash, newHash) =>
        runWithTenant(contextFor(user), async () => {
          const result = await User.updateOne(
            { _id: user._id, passwordHash: oldHash },
            { $set: { passwordHash: newHash } },
          );
          return result.modifiedCount === 1;
        }),
      );
    }
    await Tenant.updateOne({ _id: tenant._id }, { $set: { 'usage.lastActiveAt': new Date() } });

    const tokens = await startSession(user, meta);
    user.passwordHash = undefined; // never hand the hash back, even inside the service
    return { ...tokens, user };
  }

  /**
   * Rotates the refresh token. Replaying a rotated token revokes all the user's sessions, except
   * within REFRESH_GRACE_MS of its rotation: then it's a second tab or a retried request whose
   * response was lost, and the session is rotated again instead (see rotateWithinGrace).
   */
  async function refresh(refreshToken: string | undefined, meta: RequestMeta) {
    if (!refreshToken) throw refreshInvalid();
    const oldHash = hashToken(refreshToken);
    const nextToken = generateToken();
    const now = new Date();

    /** Makes nextToken current; `presented` joins the rotated hashes, briefly in grace. */
    const rotation = (presented: string) => ({
      $set: {
        refreshTokenHash: hashToken(nextToken),
        lastUsedAt: now,
        expiresAt: new Date(now.getTime() + config.refreshTokenTtlMs),
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
      $push: {
        previousTokenHashes: { $each: [presented], $slice: -MAX_PREVIOUS_TOKEN_HASHES },
        graceTokens: {
          $each: [{ hash: presented, until: new Date(now.getTime() + REFRESH_GRACE_MS) }],
          $slice: -MAX_GRACE_TOKENS,
        },
      },
    });

    // Atomic: of two concurrent requests with the same token, exactly one wins.
    let session: SessionDocument | null = await withoutTenantScope(
      'refresh: rotate session by token hash',
      () =>
        Session.findOneAndUpdate(
          { refreshTokenHash: oldHash, expiresAt: { $gt: now } },
          rotation(oldHash),
          { returnDocument: 'after' },
        ),
    );

    if (!session) {
      const grace = await rotateWithinGrace(oldHash, now, rotation);
      if (grace === 'busy') throw refreshInvalid();
      session = grace;
    }

    if (!session) {
      const reused = await withoutTenantScope('refresh: check for token reuse', () =>
        Session.findOne({ previousTokenHashes: oldHash }),
      );
      if (reused) {
        await runWithTenant(systemContext(reused.tenantId, reused.userId), () =>
          Session.deleteMany({ userId: reused.userId }),
        );
        disconnectUser(reused.userId.toString());
        logger.warn('Refresh token reuse detected; revoked all sessions for the user', {
          userId: reused.userId.toString(),
          tenantId: reused.tenantId.toString(),
        });
      }
      throw refreshInvalid();
    }

    const ctx = systemContext(session.tenantId, session.userId);
    const [user, tenant] = await Promise.all([
      runWithTenant(ctx, () => User.findById(session.userId)),
      Tenant.findById(session.tenantId),
    ]);
    if (user?.status !== 'active' || tenant?.status !== 'active') {
      await runWithTenant(ctx, () => Session.deleteOne({ _id: session._id }));
      disconnectSession(session.id);
      throw tenant?.status === 'suspended' ? tenantSuspended() : refreshInvalid();
    }

    return {
      accessToken: signAccess(user, session.id),
      expiresIn: accessTtlSeconds,
      refreshToken: nextToken,
    } satisfies IssuedTokens;
  }

  /**
   * Which live session a refresh token belongs to (its current token, or one rotated away
   * within the grace window), without rotating anything: the refresh rate limit counts per
   * session. null for anything else (unknown, expired, revoked or long-rotated tokens).
   */
  async function liveSessionIdForRefresh(refreshToken: string | undefined): Promise<string | null> {
    if (!refreshToken) return null;
    const hash = hashToken(refreshToken);
    const now = new Date();
    const session = await withoutTenantScope('refresh rate limit: find session by token hash', () =>
      Session.findOne({
        expiresAt: { $gt: now },
        $or: [
          { refreshTokenHash: hash },
          { graceTokens: { $elemMatch: { hash, until: { $gt: now } } } },
        ],
      })
        .select('_id')
        .lean(),
    );
    return session ? session._id.toString() : null;
  }

  async function logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    const hash = hashToken(refreshToken);
    // A cookie that is a few seconds behind (just rotated by another tab) still logs out.
    const ended = await withoutTenantScope('logout: delete session by token hash', () =>
      Session.findOneAndDelete({
        $or: [
          { refreshTokenHash: hash },
          { graceTokens: { $elemMatch: { hash, until: { $gt: new Date() } } } },
        ],
      })
        .select('_id')
        .lean(),
    );
    // Only this sign-in's live connections close; the user's other devices stay connected.
    if (ended) disconnectSession(ended._id.toString());
  }

  /** Runs in the request's tenant context (tenantContext middleware). */
  async function listSessions(auth: AuthContext): Promise<SessionView[]> {
    const sessions = await Session.find({
      userId: auth.userId,
      expiresAt: { $gt: new Date() },
    }).sort({
      lastUsedAt: -1,
    });
    return sessions.map((s) => ({
      id: s.id,
      userAgent: s.userAgent ?? null,
      ip: s.ip ?? null,
      createdAt: s.createdAt,
      lastUsedAt: s.lastUsedAt,
      expiresAt: s.expiresAt,
      current: s.id === auth.sessionId,
    }));
  }

  /** Runs in the request's tenant context. Another user's or tenant's session → 404. */
  async function revokeSession(auth: AuthContext, sessionId: string): Promise<void> {
    const session = await assertTenantResource(Session, sessionId, { userId: auth.userId });
    await Session.deleteOne({ _id: session._id });
    disconnectSession(session.id);
  }

  /**
   * Makes a new invite link for a user who is still 'invited', replacing any earlier one, or
   * returns null when they aren't (or, with `cooldownMs`, were sent one too recently). Must run
   * in the user's tenant context. Nothing is emailed: call deliverInvite after the commit.
   *
   * Every attempt first writes the user, so two at once conflict and run one after the other:
   * the second sees and deletes the first's link, and only one link is ever live.
   */
  async function issueInvite(input: {
    userId: Types.ObjectId;
    invitedBy: Types.ObjectId | null;
    cooldownMs?: number;
  }): Promise<IssuedInvite | null> {
    return inTransaction(async () => {
      const now = new Date();
      const expiresAt = new Date(now.getTime() + INVITE_TTL_HOURS * 3_600_000);
      const attemptId = new Types.ObjectId();
      const user = await User.findOneAndUpdate(
        {
          _id: input.userId,
          status: 'invited',
          ...(input.cooldownMs === undefined
            ? {}
            : {
                $or: [
                  { 'invitation.attemptAt': { $exists: false } },
                  { 'invitation.attemptAt': { $lte: new Date(now.getTime() - input.cooldownMs) } },
                ],
              }),
        },
        {
          $set: {
            invitation: {
              attemptId,
              attemptAt: now,
              expiresAt,
              sentAt: null,
              failedAt: null,
              failureReason: null,
              acceptedAt: null,
            },
          },
        },
        { returnDocument: 'after' },
      );
      if (!user) return null;
      if (!user.email) throw new Error('issueInvite: an invited user always has an email');
      const token = generateToken();
      await Invite.deleteMany({ userId: user._id });
      await Invite.create({
        userId: user._id,
        email: user.email,
        role: user.role,
        invitedBy: input.invitedBy,
        tokenHash: hashToken(token),
        expiresAt,
      });
      return {
        attemptId,
        attemptAt: now,
        expiresAt,
        userId: user._id,
        email: user.email,
        name: user.name,
        token,
      };
    });
  }

  /**
   * Emails an issued link and records on the user whether the email service took it. Never
   * throws: the invitation exists either way and can be sent again. Runs in the same tenant
   * context as issueInvite, outside any transaction.
   */
  async function deliverInvite(
    issued: IssuedInvite,
    tenantName: string,
  ): Promise<{ emailSent: boolean; failureReason: InviteFailure | null }> {
    let failureReason: InviteFailure | null = null;
    try {
      await mailer.send(
        inviteEmail({
          to: issued.email,
          inviteeName: issued.name,
          tenantName,
          link: `${config.clientUrl}/accept-invite#token=${issued.token}`,
          expiresInHours: INVITE_TTL_HOURS,
        }),
      );
    } catch (error) {
      failureReason = inviteFailureReason(error);
      logger.error('Invite email failed', {
        userId: issued.userId.toString(),
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
    }
    const now = new Date();
    try {
      await User.updateOne(
        { _id: issued.userId, 'invitation.attemptId': issued.attemptId },
        {
          $set:
            failureReason === null
              ? { 'invitation.sentAt': now }
              : { 'invitation.failedAt': now, 'invitation.failureReason': failureReason },
        },
      );
    } catch (error) {
      // The answer below is still true; the stored status stays 'not_sent', which allows a resend.
      logger.error('Invite delivery result could not be saved', {
        userId: issued.userId.toString(),
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
    }
    return { emailSent: failureReason === null, failureReason };
  }

  /** issueInvite + deliverInvite, for a business admin inviting a member (AUTH-5). */
  async function sendInvite(input: {
    user: UserDocument;
    tenantName: string;
    invitedBy: Types.ObjectId | null;
  }): Promise<{ emailSent: boolean }> {
    const issued = await issueInvite({ userId: input.user._id, invitedBy: input.invitedBy });
    if (!issued) throw new AppError(409, 'CONFLICT', 'This person has already joined');
    const { emailSent } = await deliverInvite(issued, input.tenantName);
    return { emailSent };
  }

  /**
   * What the accept-invite page shows before the form is sent: the name the admin typed, the
   * email and the business. Only for a live invite to an active business; otherwise the same
   * error accepting it would give.
   */
  async function previewInvite(
    token: string,
  ): Promise<{ name: string; email: string; role: string; businessName: string }> {
    const invite = await withoutTenantScope('invite preview: find invite by token hash', () =>
      Invite.findOne({ tokenHash: hashToken(token), expiresAt: { $gt: new Date() } }),
    );
    if (!invite) throw linkInvalid();
    const tenant = await Tenant.findById(invite.tenantId);
    if (tenant?.status === 'suspended') throw tenantSuspended();
    if (tenant?.status !== 'active') throw linkInvalid();
    const user = await runWithTenant(systemContext(invite.tenantId, invite.userId), () =>
      User.findOne({ _id: invite.userId, status: 'invited' }).select('name email'),
    );
    if (!user) throw linkInvalid();
    return {
      name: user.name,
      email: user.email ?? '',
      role: invite.role,
      businessName: tenant.name,
    };
  }

  async function acceptInvite(token: string, name: string, password: string): Promise<void> {
    const tokenHash = hashToken(token);
    const invite = await withoutTenantScope('accept invite: find invite by token hash', () =>
      Invite.findOne({ tokenHash, expiresAt: { $gt: new Date() } }),
    );
    if (!invite) throw linkInvalid();

    const tenant = await Tenant.findById(invite.tenantId);
    if (tenant?.status === 'suspended') throw tenantSuspended();
    if (tenant?.status !== 'active') throw linkInvalid();

    const passwordHash = await hashPassword(password);
    await runWithTenant(systemContext(invite.tenantId, invite.userId), () =>
      // Together: a link is never used up without activating the user, and one replaced by a
      // resend a moment ago no longer works.
      inTransaction(async () => {
        // Consume first (atomic): a second use of the same link finds nothing.
        const consumed = await Invite.findOneAndDelete({ _id: invite._id });
        if (!consumed) throw linkInvalid();
        const user = await User.findOneAndUpdate(
          { _id: invite.userId, status: 'invited' },
          {
            $set: {
              name,
              passwordHash,
              status: 'active',
              failedLogins: 0,
              lockUntil: null,
              'invitation.acceptedAt': new Date(),
            },
          },
          { returnDocument: 'after', runValidators: true },
        );
        if (!user) throw linkInvalid();
      }),
    );
  }

  /**
   * Starts a password reset if the email belongs to an active user of an active business.
   * Does nothing otherwise. Callers must respond identically either way and should not await
   * this, so timing doesn't reveal whether the account exists.
   */
  async function requestPasswordReset(email: string): Promise<void> {
    const user = await withoutTenantScope('forgot password: find user by email', () =>
      User.findOne({ email }),
    );
    if (user?.status !== 'active') return;
    const tenant = await Tenant.findById(user.tenantId);
    if (tenant?.status !== 'active') return;

    const token = generateToken();
    await runWithTenant(contextFor(user), async () => {
      await PasswordReset.deleteMany({ userId: user._id });
      await PasswordReset.create({
        userId: user._id,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MINUTES * 60_000),
      });
    });
    await mailer.send(
      passwordResetEmail({
        to: email,
        name: user.name,
        link: `${config.clientUrl}/reset-password#token=${token}`,
        expiresInMinutes: PASSWORD_RESET_TTL_MINUTES,
      }),
    );
  }

  /** Single use. Also unlocks the account and signs the user out everywhere. */
  async function resetPassword(token: string, password: string): Promise<void> {
    const reset = await withoutTenantScope('reset password: consume token by hash', () =>
      PasswordReset.findOneAndDelete({
        tokenHash: hashToken(token),
        expiresAt: { $gt: new Date() },
      }),
    );
    if (!reset) throw linkInvalid();

    const passwordHash = await hashPassword(password);
    await runWithTenant(systemContext(reset.tenantId, reset.userId), async () => {
      const user = await User.findOneAndUpdate(
        { _id: reset.userId, status: 'active' },
        { $set: { passwordHash, failedLogins: 0, lockUntil: null, mustChangePassword: false } },
      );
      if (!user) throw linkInvalid();
      await Promise.all([
        Session.deleteMany({ userId: reset.userId }),
        PasswordReset.deleteMany({ userId: reset.userId }),
      ]);
    });
    disconnectUser(reset.userId.toString());
  }

  /**
   * The signed-in user changes their password (TEAM-6: required after a temporary password).
   * Runs in the request's tenant context. Signs out every other device.
   */
  async function changePassword(
    auth: AuthContext,
    currentPassword: string,
    newPassword: string,
    ip: string | null,
  ): Promise<void> {
    const user = await User.findById(auth.userId).select('+passwordHash').orFail();
    if (!(await verifyPassword(currentPassword, user.passwordHash))) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed', {
        currentPassword: ['This is not your current password'],
      });
    }
    if (await verifyPassword(newPassword, user.passwordHash)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed', {
        newPassword: ['Choose a password different from the current one'],
      });
    }
    const wasTemporary = user.mustChangePassword;
    user.passwordHash = await hashPassword(newPassword);
    user.mustChangePassword = false;
    await user.save();
    await Session.deleteMany({ userId: user._id, _id: { $ne: auth.sessionId } });
    disconnectUser(auth.userId, auth.sessionId);
    await recordUserAudit({
      actorId: auth.userId,
      action: 'user.password_change',
      target: { type: 'user', id: user._id },
      meta: { wasTemporary },
      ip,
    });
  }

  return {
    login,
    changePassword,
    refresh,
    liveSessionIdForRefresh,
    logout,
    listSessions,
    revokeSession,
    sendInvite,
    issueInvite,
    deliverInvite,
    previewInvite,
    acceptInvite,
    requestPasswordReset,
    resetPassword,
  };
}

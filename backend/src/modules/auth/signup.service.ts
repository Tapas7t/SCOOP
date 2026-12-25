// Self-serve business signup (PRD AUTH-10).
//
//   POST /auth/signup → a 'pending' business and its owner (an active admin whose email is not
//   yet verified) → verification email (24 h, single use) → POST /auth/verify-email. Then, by
//   the platform signupMode: 'approval' waits for the platform owner; 'open' activates the
//   business at once. 'closed' refuses new signups. A business rejected before its owner
//   confirmed can still be confirmed, and then waits for a new decision.
//
// The response never says whether an email or phone is already registered: in that case the
// person gets an email at the address they typed instead (signupExistsEmail).
import type { Types } from 'mongoose';
import { runWithTenant, type TenantContext, withoutTenantScope } from '../../db/tenantContext.js';
import { inTransaction } from '../../db/transaction.js';
import type { Mailer, MailMessage } from '../../services/mailer.js';
import { signupExistsEmail, verifyEmailEmail } from '../../services/emailTemplates.js';
import { AppError } from '../../utils/AppError.js';
import { logger } from '../../utils/logger.js';
import { normalisePhoneField } from '../../utils/phone.js';
import { recordUserAudit } from '../audit/audit.service.js';
import { getSignupMode } from '../platform/platformSettings.model.js';
import { uniqueSlug } from '../platform/platform.service.js';
import { INDUSTRY_PRESETS } from '../tenants/industries.js';
import { Tenant, type TenantDocument } from '../tenants/tenant.model.js';
import { User, type UserDocument } from '../users/user.model.js';
import type { AuthConfig } from './auth.config.js';
import type { SignupBody } from './auth.schemas.js';
import { EMAIL_VERIFICATION_TTL_HOURS, EmailVerification } from './emailVerification.model.js';
import { hashPassword } from './password.js';
import { generateToken, hashToken } from './tokens.js';

/** Shortest time between two links for a rejected business. */
const REJECTED_RESEND_COOLDOWN_MS = 60_000;

const linkInvalid = () =>
  new AppError(400, 'INVALID_REQUEST', 'This link is invalid or has expired');

function systemContext(tenantId: Types.ObjectId): TenantContext {
  return { tenantId: tenantId.toString(), userId: null, role: 'system' };
}

function isDuplicateKey(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000
  );
}

export type SignupService = ReturnType<typeof createSignupService>;

export function createSignupService(deps: { config: AuthConfig; mailer: Mailer }) {
  const { config, mailer } = deps;
  const loginLink = `${config.clientUrl}/login`;

  /** Mail failures are logged, never shown: the response must not depend on them. */
  async function sendSafely(message: MailMessage, what: string): Promise<void> {
    try {
      await mailer.send(message);
    } catch (error) {
      logger.error(`${what} email failed`, {
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
    }
  }

  /**
   * New single-use link; replaces any earlier one. Runs in the owner's tenant context. Does
   * nothing if the business can't be confirmed any more (decided or confirmed meanwhile).
   */
  async function sendVerification(owner: UserDocument, tenant: TenantDocument): Promise<void> {
    if (!owner.email) return;
    const token = generateToken();
    const issued = await inTransaction(async () => {
      // Writing the business first makes concurrent links, decisions and confirmations of the
      // same signup take turns, so exactly one link is ever valid.
      const current = await Tenant.findOneAndUpdate(
        {
          _id: tenant._id,
          status: { $in: ['pending', 'rejected'] },
          'signup.ownerUserId': owner._id,
          'signup.emailVerifiedAt': null,
        },
        { $set: { updatedAt: new Date() } },
      );
      if (!current) return false;
      // Rejecting deletes every link, so one found here was asked for after the rejection.
      if (
        current.status === 'rejected' &&
        (await EmailVerification.exists({
          userId: owner._id,
          createdAt: { $gt: new Date(Date.now() - REJECTED_RESEND_COOLDOWN_MS) },
        }))
      ) {
        return false;
      }
      await EmailVerification.deleteMany({ userId: owner._id });
      await EmailVerification.create({
        userId: owner._id,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_HOURS * 3_600_000),
      });
      return true;
    });
    if (!issued) return;
    await sendSafely(
      verifyEmailEmail({
        to: owner.email,
        name: owner.name,
        businessName: tenant.name,
        link: `${config.clientUrl}/verify-email#token=${token}`,
        expiresInHours: EMAIL_VERIFICATION_TTL_HOURS,
      }),
      'Verification',
    );
  }

  /**
   * Same outcome for the caller whether or not the email or phone is taken. A filled-in
   * honeypot field (`website`) is a bot: nothing happens.
   */
  async function signup(input: SignupBody): Promise<void> {
    if ((await getSignupMode()) === 'closed') {
      throw new AppError(403, 'SIGNUP_CLOSED', 'New business sign-ups are closed right now.');
    }
    // Field checks first: a bad number is the caller's own typo, not account information.
    const phone = normalisePhoneField(input.phone, 'IN', 'phone');
    if (phone === null) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed', {
        phone: ['Phone is required'],
      });
    }
    if (input.website) {
      logger.info('Signup honeypot filled; ignored');
      return;
    }
    // Hash first, whatever happens next, so both paths take about as long.
    const passwordHash = await hashPassword(input.password);
    const [emailTaken, phoneTaken] = await withoutTenantScope(
      'signup: check email and phone are free',
      () => Promise.all([User.exists({ email: input.email }), User.exists({ phone })]),
    );
    if (emailTaken || phoneTaken) {
      await sendSafely(
        signupExistsEmail({ to: input.email, reason: emailTaken ? 'email' : 'phone', loginLink }),
        'Signup exists',
      );
      return;
    }

    const preset = INDUSTRY_PRESETS[input.industry];
    const tenant = await Tenant.create({
      name: input.businessName,
      slug: await uniqueSlug(input.businessName),
      status: 'pending',
      industry: input.industry,
      settings: {
        leadSources: preset.leadSources,
        lostReasons: preset.lostReasons,
        dealValue: { enabled: true, label: preset.dealValueLabel },
      },
    });
    try {
      await runWithTenant(systemContext(tenant._id), async () => {
        const owner = await User.create({
          name: input.name,
          email: input.email,
          phone,
          role: 'admin',
          status: 'active',
          passwordHash,
          emailVerified: false,
        });
        tenant.set('signup', { ownerUserId: owner._id });
        await tenant.save();
        await sendVerification(owner, tenant);
      });
    } catch (error) {
      // No transactions on standalone MongoDB: undo by hand.
      await runWithTenant(systemContext(tenant._id), () =>
        Promise.all([User.deleteMany({}), EmailVerification.deleteMany({})]),
      );
      await Tenant.deleteOne({ _id: tenant._id });
      if (isDuplicateKey(error)) {
        // Lost a race with another signup for the same email or phone.
        await sendSafely(
          signupExistsEmail({ to: input.email, reason: 'email', loginLink }),
          'Signup exists',
        );
        return;
      }
      throw error;
    }
    logger.info('Business signed up', { tenantId: tenant.id });
  }

  /**
   * Opens a verification link (single use). Returns the business's status afterwards:
   * 'active' when signupMode is 'open', otherwise 'pending' (waiting for the platform owner).
   *
   * A business rejected before its owner confirmed goes back to the approval queue, once: its
   * email is confirmed from then on, so a second rejection stands. It never opens by itself,
   * even when signupMode is 'open'. The earlier decision stays on the signup and in the log.
   */
  async function verifyEmail(token: string): Promise<{ status: 'pending' | 'active' }> {
    const open = (await getSignupMode()) === 'open';
    return inTransaction(async () => {
      const record = await withoutTenantScope('verify email: consume token by hash', () =>
        EmailVerification.findOneAndDelete({
          tokenHash: hashToken(token),
          expiresAt: { $gt: new Date() },
        }),
      );
      if (!record) throw linkInvalid();
      const tenant = await Tenant.findById(record.tenantId);
      if (!tenant || !['pending', 'rejected', 'active'].includes(tenant.status)) {
        throw linkInvalid();
      }
      const before = tenant.status;
      if (before !== 'active') {
        const now = new Date();
        const activate = before === 'pending' && open && !tenant.signup?.decidedAt;
        const saved = await Tenant.updateOne(
          { _id: tenant._id, status: before },
          {
            $set: {
              status: activate ? 'active' : 'pending',
              'signup.emailVerifiedAt': now,
              ...(activate ? { 'signup.decidedAt': now } : {}),
            },
          },
        );
        if (saved.matchedCount === 0) throw linkInvalid();
        tenant.status = activate ? 'active' : 'pending';
      }
      await runWithTenant(systemContext(tenant._id), async () => {
        await User.updateOne({ _id: record.userId }, { $set: { emailVerified: true } });
        if (before === 'rejected') {
          await recordUserAudit({
            actorId: record.userId.toString(),
            action: 'tenant.signup_reopened',
            target: { type: 'tenant', id: tenant._id },
            meta: { previousStatus: before },
          });
        }
      });
      return { status: tenant.status === 'active' ? 'active' : 'pending' };
    });
  }

  /**
   * A new link for a signed-up owner who hasn't verified yet, including one whose business was
   * rejected meanwhile. Does nothing otherwise; callers respond the same either way and don't
   * await it.
   */
  async function resendVerification(email: string): Promise<void> {
    const owner = await withoutTenantScope('resend verification: find user by email', () =>
      User.findOne({ email, emailVerified: false, status: 'active' }),
    );
    if (!owner) return;
    const tenant = await Tenant.findById(owner.tenantId);
    if (!tenant) return;
    await runWithTenant(systemContext(tenant._id), () => sendVerification(owner, tenant));
  }

  return { signup, verifyEmail, resendVerification };
}

// Self-serve business signup (PRD AUTH-10).
//
//   POST /auth/signup → a 'pending' business and its owner (an active admin whose email is not
//   yet verified) → verification email (24 h, single use) → POST /auth/verify-email. Then, by
//   the platform signupMode: 'approval' waits for the platform owner; 'open' activates the
//   business at once. 'closed' refuses new signups.
//
// The response never says whether an email or phone is already registered: in that case the
// person gets an email at the address they typed instead (signupExistsEmail).
import type { Types } from 'mongoose';
import { runWithTenant, type TenantContext, withoutTenantScope } from '../../db/tenantContext.js';
import type { Mailer, MailMessage } from '../../services/mailer.js';
import { signupExistsEmail, verifyEmailEmail } from '../../services/emailTemplates.js';
import { AppError } from '../../utils/AppError.js';
import { logger } from '../../utils/logger.js';
import { normalisePhoneField } from '../../utils/phone.js';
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

  /** New single-use link; replaces any earlier one. Runs in the owner's tenant context. */
  async function sendVerification(owner: UserDocument, tenant: TenantDocument): Promise<void> {
    if (!owner.email) return;
    const token = generateToken();
    await EmailVerification.deleteMany({ userId: owner._id });
    await EmailVerification.create({
      userId: owner._id,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_HOURS * 3_600_000),
    });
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
   */
  async function verifyEmail(token: string): Promise<{ status: 'pending' | 'active' }> {
    const record = await withoutTenantScope('verify email: consume token by hash', () =>
      EmailVerification.findOneAndDelete({
        tokenHash: hashToken(token),
        expiresAt: { $gt: new Date() },
      }),
    );
    if (!record) throw linkInvalid();
    const tenant = await Tenant.findById(record.tenantId);
    if (!tenant || (tenant.status !== 'pending' && tenant.status !== 'active')) {
      throw linkInvalid();
    }
    await runWithTenant(systemContext(tenant._id), () =>
      User.updateOne({ _id: record.userId }, { $set: { emailVerified: true } }),
    );
    if (tenant.status === 'pending') {
      const now = new Date();
      tenant.set('signup.emailVerifiedAt', now);
      if ((await getSignupMode()) === 'open') {
        tenant.status = 'active';
        tenant.set('signup.decidedAt', now);
      }
      await tenant.save();
    }
    return { status: tenant.status === 'active' ? 'active' : 'pending' };
  }

  /**
   * A new link for a signed-up owner who hasn't verified yet. Does nothing otherwise; callers
   * respond the same either way and don't await it.
   */
  async function resendVerification(email: string): Promise<void> {
    const owner = await withoutTenantScope('resend verification: find user by email', () =>
      User.findOne({ email, emailVerified: false, status: 'active' }),
    );
    if (!owner) return;
    const tenant = await Tenant.findById(owner.tenantId);
    if (tenant?.status !== 'pending') return;
    await runWithTenant(systemContext(tenant._id), () => sendVerification(owner, tenant));
  }

  return { signup, verifyEmail, resendVerification };
}

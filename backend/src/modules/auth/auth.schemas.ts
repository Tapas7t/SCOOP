import { z } from 'zod';
import { INDUSTRIES } from '../tenants/industries.js';
import { PASSWORD_RULES } from './passwordPolicy.js';

export const emailSchema = z
  .string({ error: 'Email is required' })
  .trim()
  .toLowerCase()
  .min(1, 'Email is required')
  .pipe(z.email({ error: 'Must be a valid email address' }).max(254));

/** For setting a password: every unmet rule is reported. Never trimmed or changed. */
export const passwordSchema = z
  .string({ error: 'Password is required' })
  .superRefine((value, ctx) => {
    for (const rule of PASSWORD_RULES) {
      if (!rule.test(value)) ctx.addIssue({ code: 'custom', message: rule.message });
    }
  });

/** Login accepts any stored password: no strength rules, only a sanity cap. */
const loginPasswordSchema = z
  .string({ error: 'Password is required' })
  .min(1, 'Password is required')
  .max(1024, 'Password is too long');

const tokenSchema = z
  .string({ error: 'Token is required' })
  .min(16, 'Token is invalid')
  .max(256, 'Token is invalid');

export const nameSchema = z
  .string({ error: 'Name is required' })
  .trim()
  .min(1, 'Name is required')
  .max(100, 'Must be at most 100 characters');

export const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a valid id');

/**
 * AUTH-11: `identifier` is an email or a phone number. `email` is still accepted (older
 * clients and the Postman collection).
 */
export const loginBody = z
  .object({
    identifier: z.string().trim().min(1, 'Enter your email or phone number').max(254).optional(),
    email: z.string().trim().min(1).max(254).optional(),
    password: loginPasswordSchema,
  })
  .refine((b) => (b.identifier ?? b.email) !== undefined, {
    error: 'Enter your email or phone number',
    path: ['identifier'],
  })
  .transform(({ identifier, email, password }) => ({
    identifier: identifier ?? email ?? '',
    password,
  }));
export type LoginBody = z.output<typeof loginBody>;

/** AUTH-10: public business signup. `website` is a honeypot: people never see or fill it. */
export const signupBody = z
  .object({
    businessName: z
      .string({ error: 'Business name is required' })
      .trim()
      .min(2, 'Must be at least 2 characters')
      .max(120, 'Must be at most 120 characters'),
    industry: z.enum(INDUSTRIES, { error: 'Pick an industry' }),
    name: nameSchema,
    email: emailSchema,
    phone: z
      .string({ error: 'Phone is required' })
      .trim()
      .min(1, 'Phone is required')
      .max(30, 'Must be a valid phone number'),
    password: passwordSchema,
    website: z.string().max(500).optional(),
  })
  .strict();
export type SignupBody = z.output<typeof signupBody>;

export const verifyEmailBody = z.object({ token: tokenSchema });
export type VerifyEmailBody = z.output<typeof verifyEmailBody>;

export const resendVerificationBody = z.object({ email: emailSchema });
export type ResendVerificationBody = z.output<typeof resendVerificationBody>;

export const changePasswordBody = z
  .object({
    currentPassword: loginPasswordSchema,
    newPassword: passwordSchema,
  })
  .strict();
export type ChangePasswordBody = z.output<typeof changePasswordBody>;

export const acceptInviteBody = z.object({
  token: tokenSchema,
  name: nameSchema,
  password: passwordSchema,
});
export type AcceptInviteBody = z.output<typeof acceptInviteBody>;

export const invitePreviewBody = z.object({ token: tokenSchema });
export type InvitePreviewBody = z.output<typeof invitePreviewBody>;

export const forgotPasswordBody = z.object({ email: emailSchema });
export type ForgotPasswordBody = z.output<typeof forgotPasswordBody>;

export const resetPasswordBody = z.object({ token: tokenSchema, password: passwordSchema });
export type ResetPasswordBody = z.output<typeof resetPasswordBody>;

export const idParams = z.object({ id: objectIdSchema });
export type IdParams = z.output<typeof idParams>;

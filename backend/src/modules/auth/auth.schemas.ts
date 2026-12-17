import { z } from 'zod';

const MAX_PASSWORD_BYTES = 72; // bcrypt ignores everything after 72 bytes

export const emailSchema = z
  .string({ error: 'Email is required' })
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: 'Must be a valid email address' }).max(254));

/** Password rules for setting a password (PRD: minimum 8 characters). */
export const passwordSchema = z
  .string({ error: 'Password is required' })
  .min(8, 'Must be at least 8 characters')
  .refine((value) => Buffer.byteLength(value, 'utf8') <= MAX_PASSWORD_BYTES, {
    error: 'Must be at most 72 bytes',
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

export const loginBody = z.object({ email: emailSchema, password: loginPasswordSchema });
export type LoginBody = z.output<typeof loginBody>;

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

import { z } from 'zod';
import { isPasswordTooLong, PASSWORD_RULES } from './passwordPolicy';

/** Same rules as the API: trimmed and lower-cased, then checked. */
export const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'Enter an email address')
  .pipe(z.email({ error: 'Enter a valid email address' }).max(254, 'Use at most 254 characters'));

/** AUTH-11: an email or a phone number; the server decides which. */
export const loginSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(1, 'Enter your email or phone number')
    .refine(
      (v) => (v.includes('@') ? emailField.safeParse(v).success : /^\+?[\d\s()-]{6,20}$/.test(v)),
      {
        error: 'Enter a valid email or phone number',
      },
    ),
  password: z.string().min(1, 'Enter your password'),
});
export type LoginValues = z.input<typeof loginSchema>;

/** For setting a password. Never trimmed: what is typed is what is sent. */
export const newPasswordField = z.string().superRefine((value, ctx) => {
  const fail = (message: string) => {
    ctx.addIssue({ code: 'custom', message });
  };
  if (value === '') {
    fail('Enter a password');
    return;
  }
  for (const rule of PASSWORD_RULES) if (!rule.test(value)) fail(rule.error);
  if (isPasswordTooLong(value)) fail('Use at most 72 characters');
});

export const setPasswordSchema = z
  .object({ password: newPasswordField, confirmPassword: z.string() })
  .refine((v) => v.password === v.confirmPassword, {
    path: ['confirmPassword'],
    error: "Passwords don't match",
  });
export type SetPasswordValues = z.input<typeof setPasswordSchema>;

export const acceptInviteSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter your name').max(100, 'Use at most 100 characters'),
    password: newPasswordField,
    confirmPassword: z.string(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    path: ['confirmPassword'],
    error: "Passwords don't match",
  });
export type AcceptInviteValues = z.input<typeof acceptInviteSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: newPasswordField,
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ['confirmPassword'],
    error: "Passwords don't match",
  })
  .refine((v) => v.newPassword !== v.currentPassword, {
    path: ['newPassword'],
    error: 'Choose a password different from the current one',
  });
export type ChangePasswordValues = z.input<typeof changePasswordSchema>;

export const forgotPasswordSchema = z.object({ email: emailField });
export type ForgotPasswordValues = z.input<typeof forgotPasswordSchema>;

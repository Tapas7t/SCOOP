import { z } from 'zod';

export const emailField = z
  .string()
  .trim()
  .min(1, 'Enter your email')
  .pipe(z.email({ error: 'Enter a valid email address' }));

export const loginSchema = z.object({
  email: emailField,
  password: z.string().min(1, 'Enter your password'),
});
export type LoginValues = z.input<typeof loginSchema>;

/** Same rules as the API: at least 8 characters, at most 72 bytes (bcrypt's limit). */
export const newPasswordField = z
  .string()
  .min(8, 'Use at least 8 characters')
  .refine((value) => new TextEncoder().encode(value).length <= 72, {
    error: 'Use at most 72 characters',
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

export const forgotPasswordSchema = z.object({ email: emailField });
export type ForgotPasswordValues = z.input<typeof forgotPasswordSchema>;

import { z } from 'zod';

export const emailField = z
  .string()
  .trim()
  .min(1, 'Enter your email')
  .pipe(z.email({ error: 'Enter a valid email address' }));

/** AUTH-11: an email or a phone number; the server decides which. */
export const loginSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(1, 'Enter your email or phone number')
    .refine((v) => v.includes('@') || /^\+?[\d\s()-]{6,20}$/.test(v), {
      error: 'Enter a valid email or phone number',
    }),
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

export const phoneField = z
  .string()
  .trim()
  .min(1, 'Enter a phone number')
  .regex(/^\+?[\d\s()-]{6,20}$/, { error: 'Enter a valid phone number' });

export const signupSchema = z.object({
  businessName: z
    .string()
    .trim()
    .min(2, 'Use at least 2 characters')
    .max(120, 'Use at most 120 characters'),
  industry: z.enum(['real_estate', 'education', 'insurance', 'finance', 'other'], {
    error: 'Pick your industry',
  }),
  name: z.string().trim().min(1, 'Enter your name').max(100, 'Use at most 100 characters'),
  email: emailField,
  phone: phoneField,
  password: newPasswordField,
  website: z.string(),
});
export type SignupValues = z.input<typeof signupSchema>;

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

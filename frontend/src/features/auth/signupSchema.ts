// Kept apart from schemas.ts so the log-in page doesn't load the phone number rules.
import { z } from 'zod';
import { phoneField } from '../../lib/phone';
import { emailField, newPasswordField } from './schemas';

export const signupSchema = z
  .object({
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
    // The API reads a sign-up number without a country code as Indian.
    phone: phoneField('IN'),
    password: newPasswordField,
    confirmPassword: z.string().min(1, 'Confirm your password'),
    website: z.string(),
  })
  .refine((v) => v.confirmPassword === '' || v.password === v.confirmPassword, {
    path: ['confirmPassword'],
    error: "Passwords don't match",
    // Checked even while other fields (such as the industry) are still missing.
    when: () => true,
  });
export type SignupValues = z.input<typeof signupSchema>;

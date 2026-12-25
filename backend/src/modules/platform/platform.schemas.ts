import { z } from 'zod';
import { emailSchema, nameSchema, objectIdSchema, passwordSchema } from '../auth/auth.schemas.js';
import { currenciesOf } from '../tenants/countries.js';
import { INDUSTRIES } from '../tenants/industries.js';
import { isTimeZone, TENANT_STATUSES } from '../tenants/tenant.model.js';
import { SIGNUP_MODES } from './platformSettings.model.js';

export const platformLoginBody = z.object({
  email: emailSchema,
  password: z.string({ error: 'Password is required' }).min(1, 'Password is required').max(1024),
  /** The 6-digit code from the owner's authenticator app (PRD §8: MFA required). */
  code: z
    .string({ error: 'Enter the 6-digit code from your authenticator app' })
    .trim()
    .regex(/^\d{6}$/, { error: 'Enter the 6-digit code from your authenticator app' }),
});
export type PlatformLoginBody = z.output<typeof platformLoginBody>;

/** Platform owners follow the same policy as everyone else (passwordPolicy.ts). */
export const platformPasswordSchema = passwordSchema;

const createTenantFields = z.object({
  name: z
    .string({ error: 'Name is required' })
    .trim()
    .min(2, 'Must be at least 2 characters')
    .max(120, 'Must be at most 120 characters'),
  timezone: z
    .string()
    .trim()
    .refine(isTimeZone, { error: 'Must be an IANA time zone, e.g. Asia/Kolkata' })
    .default('Asia/Kolkata'),
  adminEmail: emailSchema,
  adminName: nameSchema,
  /** Pre-fills lead sources, lost reasons and the deal value label (SET-5). */
  industry: z.enum(INDUSTRIES).default('other'),
  country: z
    .string()
    .refine((c) => currenciesOf(c).length > 0, { error: 'Use a 2-letter country code, e.g. IN' })
    .default('IN'),
  /** One in use in that country; left out: its main one. */
  currency: z.string().optional(),
});
export const createTenantBody = createTenantFields.transform((body, ctx) => {
  const allowed = currenciesOf(body.country);
  const currency = body.currency ?? allowed[0];
  if (currency === undefined || !allowed.includes(currency)) {
    ctx.addIssue({
      code: 'custom',
      path: ['currency'],
      message: `Not used in this country. Use ${allowed.join(' or ')}`,
    });
    return z.NEVER;
  }
  return { ...body, currency };
});
export type CreateTenantBody = z.output<typeof createTenantBody>;

export const updateTenantBody = z.object({
  status: z.enum(['active', 'suspended'], { error: "Must be 'active' or 'suspended'" }),
});
export type UpdateTenantBody = z.output<typeof updateTenantBody>;

export const listTenantsQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(TENANT_STATUSES).optional(),
  /** Part of the name, slug or time zone, in any case. */
  search: z.string().trim().max(120, 'Must be at most 120 characters').optional(),
});
export type ListTenantsQuery = z.output<typeof listTenantsQuery>;

export const approveTenantBody = z
  .object({
    /** The status the platform owner was shown; refused if it has changed since. */
    expectedStatus: z.enum(['pending', 'rejected']).optional(),
  })
  .strict();
export type ApproveTenantBody = z.output<typeof approveTenantBody>;

export const rejectTenantBody = z
  .object({
    /** Optional; sent to the owner in the email. */
    reason: z.string().trim().max(500, 'At most 500 characters').optional(),
  })
  .strict();
export type RejectTenantBody = z.output<typeof rejectTenantBody>;

export const updatePlatformSettingsBody = z
  .object({
    signupMode: z.enum(SIGNUP_MODES, { error: "Must be 'approval', 'open' or 'closed'" }),
  })
  .strict();
export type UpdatePlatformSettingsBody = z.output<typeof updatePlatformSettingsBody>;

export const tenantIdParams = z.object({ id: objectIdSchema });
export type TenantIdParams = z.output<typeof tenantIdParams>;

export const tenantAdminParams = z.object({ id: objectIdSchema, userId: objectIdSchema });
export type TenantAdminParams = z.output<typeof tenantAdminParams>;

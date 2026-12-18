import { z } from 'zod';
import { emailSchema, nameSchema, objectIdSchema, passwordSchema } from '../auth/auth.schemas.js';
import { AVAILABILITY, USER_ROLES, USER_STATUSES } from '../users/user.roles.js';

export const paginationQuery = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};

export const listTeamQuery = z.object({
  ...paginationQuery,
  role: z.enum(USER_ROLES).optional(),
  status: z.enum(USER_STATUSES).optional(),
  search: z.string().trim().max(100).optional(),
});
export type ListTeamQuery = z.output<typeof listTeamQuery>;

export const inviteBody = z.object({
  email: emailSchema,
  name: nameSchema,
  role: z.enum(USER_ROLES, { error: "Must be 'admin' or 'agent'" }),
});
export type InviteBody = z.output<typeof inviteBody>;

/** Free text here; normalised to E.164 with the business's country in the service. */
export const phoneInput = z.string().trim().max(32).nullable();

/**
 * TEAM-6: an admin creates a member with a temporary password (for people without email, or
 * to skip the invite step). Phone is required: it's how they log in when there's no email.
 */
export const createMemberBody = z
  .object({
    name: nameSchema,
    phone: z
      .string({ error: 'Phone is required' })
      .trim()
      .min(1, 'Phone is required')
      .max(32, 'Must be a valid phone number'),
    email: z.preprocess((v) => (v === '' || v === null ? undefined : v), emailSchema.optional()),
    role: z.enum(USER_ROLES, { error: "Must be 'admin' or 'agent'" }),
    temporaryPassword: passwordSchema,
  })
  .strict();
export type CreateMemberBody = z.output<typeof createMemberBody>;

export const updateMemberBody = z
  .object({
    name: nameSchema.optional(),
    phone: phoneInput.optional(),
    role: z.enum(USER_ROLES, { error: "Must be 'admin' or 'agent'" }).optional(),
    leadCap: z.number().int().min(0).max(10_000).nullable().optional(),
    availability: z.enum(AVAILABILITY).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    error: 'Nothing to update',
  });
export type UpdateMemberBody = z.output<typeof updateMemberBody>;

/** PATCH /users/me: what people may change about themselves. Email and role stay with admins. */
export const updateMeBody = z
  .object({ name: nameSchema.optional(), phone: phoneInput.optional() })
  .strict()
  .refine((body) => Object.keys(body).length > 0, { error: 'Nothing to update' });
export type UpdateMeBody = z.output<typeof updateMeBody>;

export const deactivateBody = z.object({
  // "redistribute": open leads become unassigned and flagged needsAssignment until the
  // distribution rules ship; otherwise the id of the agent who takes them over.
  handover: z.union([z.literal('redistribute'), objectIdSchema], {
    error: "Must be 'redistribute' or an agent id",
  }),
});
export type DeactivateBody = z.output<typeof deactivateBody>;

export const availabilityBody = z.object({
  availability: z.enum(AVAILABILITY, { error: "Must be 'available' or 'away'" }),
});
export type AvailabilityBody = z.output<typeof availabilityBody>;

export const recentActivityQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(15),
});
export type RecentActivityQuery = z.output<typeof recentActivityQuery>;

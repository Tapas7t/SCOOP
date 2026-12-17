import { z } from 'zod';
import { objectIdSchema } from '../auth/auth.schemas.js';
import { paginationQuery } from '../team/team.schemas.js';

const header = z.string().trim().min(1).max(120).nullable().optional();

export const confirmImportBody = z.object({
  mapping: z
    .object({
      name: header,
      phone: header,
      email: header,
      city: header,
      source: header,
      notes: header,
    })
    .refine((m) => Boolean(m.phone) || Boolean(m.email), {
      error: 'Map a phone or an email column',
      path: ['phone'],
    }),
  /** Keep unmapped columns as extra fields on the lead (IMP-2). */
  keepExtra: z.boolean().default(true),
  duplicatePolicy: z.enum(['skip', 'update']),
  /** "auto" = round-robin, "none" = leave unassigned, or an agent id (DIST-3). */
  distribution: z.union([z.literal('auto'), z.literal('none'), objectIdSchema]),
});
export type ConfirmImportBody = z.output<typeof confirmImportBody>;

export const listImportsQuery = z.object({ ...paginationQuery });
export type ListImportsQuery = z.output<typeof listImportsQuery>;

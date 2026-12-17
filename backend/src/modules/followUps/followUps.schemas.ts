import { z } from 'zod';
import { objectIdSchema } from '../auth/auth.schemas.js';
import { NOTE_MAX_LENGTH } from '../leads/lead.rules.js';
import { paginationQuery } from '../team/team.schemas.js';

const YEAR_MS = 366 * 24 * 3_600_000;

export const scheduleFollowUpBody = z.object({
  dueAt: z.iso
    .datetime({ offset: true, error: 'Must be a date and time' })
    .transform((v) => new Date(v))
    // A minute of slack for clock skew; at most a year ahead.
    .refine((d) => d.getTime() > Date.now() - 60_000, { error: 'Pick a time in the future' })
    .refine((d) => d.getTime() < Date.now() + YEAR_MS, { error: 'Pick a time within a year' }),
  note: z.string().trim().max(NOTE_MAX_LENGTH).optional(),
});
export type ScheduleFollowUpBody = z.output<typeof scheduleFollowUpBody>;

export const FOLLOW_UP_WHEN = ['today', 'overdue', 'upcoming', 'all'] as const;

export const listFollowUpsQuery = z.object({
  ...paginationQuery,
  /**
   * today = due by the end of today in the business's time zone (overdue included);
   * overdue = due before now; upcoming = due after now; all = every pending one.
   */
  when: z.enum(FOLLOW_UP_WHEN).default('today'),
  leadId: objectIdSchema.optional(),
  /** Admins only: one agent's follow-ups. Agents always get their own. */
  agentId: objectIdSchema.optional(),
});
export type ListFollowUpsQuery = z.output<typeof listFollowUpsQuery>;

export const updateFollowUpBody = z.object({
  action: z.enum(['done', 'cancel']),
  note: z.string().trim().max(NOTE_MAX_LENGTH).optional(),
});
export type UpdateFollowUpBody = z.output<typeof updateFollowUpBody>;

import { z } from 'zod';
import { dateKey, refineRange } from '../../utils/dateRange.js';
import { objectIdSchema } from '../auth/auth.schemas.js';
import { paginationQuery, phoneInput } from '../team/team.schemas.js';
import { CONTACT_OUTCOMES, LEAD_FLAGS, LEAD_STATUSES, NOTE_MAX_LENGTH } from './lead.rules.js';

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

const leadName = z
  .string({ error: 'Name is required' })
  .trim()
  .min(1, 'Name is required')
  .max(120, 'Must be at most 120 characters');

const leadEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .refine((v) => v === '' || z.email().safeParse(v).success, {
    error: 'Must be a valid email address',
  })
  .transform((v) => (v === '' ? null : v))
  .nullable();

/** Extra columns: plain-text values under simple keys (no dots or $). */
const extraSchema = z
  .record(
    z.string().regex(/^[A-Za-z0-9 _-]{1,50}$/, 'Keys: letters, digits, space, _ or -'),
    z.string().max(500),
  )
  .refine((v) => Object.keys(v).length <= 30, { error: 'At most 30 extra fields' });

/** "a,b" or repeated params → array of allowed values. */
function csvEnum<T extends readonly [string, ...string[]]>(values: T) {
  return z
    .union([z.string(), z.array(z.string())])
    .transform((v) => (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.enum(values)).max(values.length));
}

export const LEAD_SORTS = [
  'newest',
  'oldest',
  'followUp',
  'followUpLatest',
  'recentActivity',
  'leastRecentActivity',
  'name',
  'nameDesc',
  'latestNote',
] as const;

/** Funnel stages a lead has reached (the dashboard's definitions, for drill-down). */
export const LEAD_STAGES = ['contacted', 'qualified'] as const;

const listLeadsObject = z.object({
  ...paginationQuery,
  status: csvEnum(LEAD_STATUSES).optional(),
  source: z.string().trim().max(60).optional(),
  lostReason: z.string().trim().max(60).optional(),
  // Admins only (agents always see their own): an agent id, or 'unassigned'.
  assignedTo: z.union([z.literal('unassigned'), objectIdSchema]).optional(),
  flags: csvEnum(LEAD_FLAGS).optional(),
  search: z.string().trim().max(100).optional(),
  // "Follow-ups due": open leads with nextFollowUpAt before this instant (client sends end of today).
  followUpDueBefore: z.iso.datetime({ offset: true }).optional(),
  sort: z.enum(LEAD_SORTS).default('newest'),
  // Calendar days in the business time zone, on the creation, closing or first-contact date
  // (with assignedInRange: on the assignment's date instead).
  from: dateKey.optional(),
  to: dateKey.optional(),
  dateField: z.enum(['createdAt', 'closedAt', 'firstContactAt']).default('createdAt'),
  reached: z.enum(LEAD_STAGES).optional(),
  // Report drill-downs (reports/populations.ts). Admins only: an agent id, or 'unassigned'.
  // Owner at the first contact / when the lead closed (older leads: their current owner).
  firstContactOwner: z.union([z.literal('unassigned'), objectIdSchema]).optional(),
  closedOwner: z.union([z.literal('unassigned'), objectIdSchema]).optional(),
  // Who actually made the first contact.
  firstContactBy: objectIdSchema.optional(),
  // The first-contact SLA result recorded with the first contact.
  sla: z.enum(['met', 'missed']).optional(),
  // Leads given to this agent by an assignment event in from..to (workload).
  assignedInRange: objectIdSchema.optional(),
  // "Recent notes" quick view: leads with a note in the last RECENT_NOTE_HOURS.
  recentNote: z.literal('true').optional(),
});
export const listLeadsQuery = refineRange(listLeadsObject);
export type ListLeadsQuery = z.output<typeof listLeadsQuery>;

/** CSV export: the list's filters and sort, no paging (PRD REP-6). */
export const exportLeadsQuery = refineRange(listLeadsObject.omit({ page: true, limit: true }));
export type ExportLeadsQuery = z.output<typeof exportLeadsQuery>;

export const createLeadBody = z
  .object({
    name: leadName,
    phone: phoneInput.optional(),
    email: leadEmail.optional(),
    city: optionalText(100),
    source: optionalText(60),
    extra: extraSchema.optional(),
    doNotCall: z.boolean().optional(),
    // Admins only; agents' leads are always assigned to themselves.
    assignedTo: objectIdSchema.nullable().optional(),
  })
  .refine((b) => Boolean(b.phone?.trim()) || Boolean(b.email), {
    path: ['phone'],
    error: 'Enter a phone number or an email',
  });
export type CreateLeadBody = z.output<typeof createLeadBody>;

export const updateLeadBody = z
  .object({
    name: leadName.optional(),
    phone: phoneInput.optional(),
    email: leadEmail.optional(),
    city: optionalText(100),
    source: optionalText(60),
    extra: extraSchema.optional(),
    doNotCall: z.boolean().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    error: 'Nothing to update',
  });
export type UpdateLeadBody = z.output<typeof updateLeadBody>;

const note = z
  .string()
  .trim()
  .max(NOTE_MAX_LENGTH, `Must be at most ${String(NOTE_MAX_LENGTH)} characters`);

export const changeStatusBody = z.object({
  status: z.enum(LEAD_STATUSES, { error: 'Must be a valid status' }),
  lostReason: z.string().trim().min(1).max(60).optional(),
  // Paise (integer). ₹1 = 100.
  wonValue: z.number().int('Must be a whole number of paise').positive().max(1e13).optional(),
  note: note.optional(),
});
export type ChangeStatusBody = z.output<typeof changeStatusBody>;

export const logActivityBody = z.discriminatedUnion('type', [
  z.object({
    type: z.enum(['call', 'whatsapp']),
    outcome: z.enum(CONTACT_OUTCOMES, { error: 'Choose an outcome' }),
    note: note.optional(),
  }),
  z.object({ type: z.literal('note'), note: note.min(1, 'Write a note') }),
]);
export type LogActivityBody = z.output<typeof logActivityBody>;

/** /leads/:id/activities/:activityId/note */
export const noteParams = z.object({ id: objectIdSchema, activityId: objectIdSchema });
export type NoteParams = z.output<typeof noteParams>;

export const editNoteBody = z.object({ note: note.min(1, 'Write a note') });
export type EditNoteBody = z.output<typeof editNoteBody>;

export const listActivitiesQuery = z.object({
  cursor: objectIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListActivitiesQuery = z.output<typeof listActivitiesQuery>;

export const assignLeadsBody = z.object({
  // 200 ids ≈ 5.4 KB: stays under the 10 KB body limit.
  leadIds: z.array(objectIdSchema).min(1, 'Select at least one lead').max(200),
  /** An agent id, or "auto" for round-robin across eligible agents (PRD DIST-1, DIST-4). */
  agentId: z.union([z.literal('auto'), objectIdSchema]),
});
export type AssignLeadsBody = z.output<typeof assignLeadsBody>;

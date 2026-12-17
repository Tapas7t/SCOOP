// Calendar-day ranges ("YYYY-MM-DD", inclusive) read in the business time zone. Shared by the
// dashboard (/reports/summary) and the Leads list, so a drill-down from a dashboard number
// selects exactly the leads that number counted.
import { z } from 'zod';
import { addDays, startOfDayIn } from './timezone.js';

export const dateKey = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Use the format YYYY-MM-DD' })
  .refine(
    (v) =>
      !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
      new Date(`${v}T00:00:00Z`).toISOString().startsWith(v),
    { error: 'Not a real date' },
  );

const MAX_DAYS = 366;

/** from ≤ to and at most a year apart (when both are given). Errors land on "from". */
export function refineRange<T extends { from?: string | undefined; to?: string | undefined }>(
  schema: z.ZodType<T>,
) {
  return schema
    .refine((q) => !q.from || !q.to || q.from <= q.to, {
      error: '"from" must be on or before "to"',
      path: ['from'],
    })
    .refine(
      (q) =>
        !q.from ||
        !q.to ||
        Date.parse(`${q.to}T00:00:00Z`) - Date.parse(`${q.from}T00:00:00Z`) <=
          MAX_DAYS * 86_400_000,
      { error: 'Pick a range of at most a year', path: ['from'] },
    );
}

/** The instants covering whole days `from`..`to` in `timezone`. Open ends stay undefined. */
export function rangeBounds(
  timezone: string,
  from: string | undefined,
  to: string | undefined,
): { $gte?: Date; $lte?: Date } {
  const bounds: { $gte?: Date; $lte?: Date } = {};
  if (from) bounds.$gte = startOfDayIn(timezone, from);
  if (to) bounds.$lte = new Date(startOfDayIn(timezone, addDays(to, 1)).getTime() - 1);
  return bounds;
}

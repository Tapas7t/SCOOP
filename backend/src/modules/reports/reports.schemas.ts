import { z } from 'zod';

const dateKey = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Use the format YYYY-MM-DD' })
  .refine(
    (v) =>
      !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
      new Date(`${v}T00:00:00Z`).toISOString().startsWith(v),
    {
      error: 'Not a real date',
    },
  );

/** Inclusive calendar days in the business time zone. Defaults to the last 30 days. */
export const summaryQuery = z
  .object({ from: dateKey.optional(), to: dateKey.optional() })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    error: '"from" must be on or before "to"',
    path: ['from'],
  })
  .refine(
    (q) =>
      !q.from ||
      !q.to ||
      Date.parse(`${q.to}T00:00:00Z`) - Date.parse(`${q.from}T00:00:00Z`) <= 366 * 86_400_000,
    { error: 'Pick a range of at most a year', path: ['from'] },
  );
export type SummaryQuery = z.output<typeof summaryQuery>;

import { z } from 'zod';
import { dateKey, refineRange } from '../../utils/dateRange.js';
import { objectIdSchema } from '../auth/auth.schemas.js';

/**
 * Inclusive calendar days in the business time zone. Defaults to the last 30 days.
 * agentId narrows every number to the leads assigned to that agent (the Agent page).
 */
export const summaryQuery = refineRange(
  z.object({
    from: dateKey.optional(),
    to: dateKey.optional(),
    agentId: objectIdSchema.optional(),
  }),
);
export type SummaryQuery = z.output<typeof summaryQuery>;

const monthOrYear = z
  .string()
  .regex(/^\d{4}(-(0[1-9]|1[0-2]))?$/, 'Use the format YYYY-MM or YYYY');

/**
 * Monthly / yearly periods (calendar, in the business time zone): from..to inclusive, at most
 * 24 months or 5 years, none in the future. agentId narrows each number by its own attribution.
 */
export const periodsQuery = z.object({
  granularity: z.enum(['month', 'year']),
  from: monthOrYear,
  to: monthOrYear,
  agentId: objectIdSchema.optional(),
});
export type PeriodsQuery = z.output<typeof periodsQuery>;

/** One month ("YYYY-MM") or year ("YYYY") in detail: agents, sources, lost reasons. */
export const periodDetailQuery = z.object({
  period: monthOrYear,
  agentId: objectIdSchema.optional(),
});
export type PeriodDetailQuery = z.output<typeof periodDetailQuery>;

/** The trend chart: days of a month or months of a year, between two calendar days. */
export const trendsQuery = refineRange(
  z.object({
    granularity: z.enum(['day', 'month']),
    from: dateKey,
    to: dateKey,
    agentId: objectIdSchema.optional(),
  }),
);
export type TrendsQuery = z.output<typeof trendsQuery>;

/** CSV of a report: "periods" takes granularity/from/to; the others take a period. */
export const reportExportQuery = z
  .object({
    report: z.enum(['periods', 'agents', 'sources', 'lostReasons']),
    granularity: z.enum(['month', 'year']).optional(),
    from: monthOrYear.optional(),
    to: monthOrYear.optional(),
    period: monthOrYear.optional(),
    agentId: objectIdSchema.optional(),
  })
  .superRefine((q, ctx) => {
    const need = (key: 'granularity' | 'from' | 'to' | 'period') => {
      if (q[key] === undefined) ctx.addIssue({ code: 'custom', path: [key], message: 'Required' });
    };
    if (q.report === 'periods') {
      need('granularity');
      need('from');
      need('to');
    } else {
      need('period');
    }
  });
export type ReportExportQuery = z.output<typeof reportExportQuery>;

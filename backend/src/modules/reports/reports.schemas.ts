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

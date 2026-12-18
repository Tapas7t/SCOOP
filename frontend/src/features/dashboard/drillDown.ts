// Dashboard drill-down: the date range lives in the URL, and every number links to the
// Leads page with the filters that reproduce it.
import { useSearchParams } from 'react-router';
import { isDateKey, presetRange } from '../../lib/dateRange';

export interface Range {
  from: string;
  to: string;
}

/** Leads-list filters a dashboard number stands for. Agent: an id or "unassigned". */
export interface Drill {
  status?: string;
  agent?: string;
  reached?: 'contacted' | 'qualified';
  source?: string;
  lostReason?: string;
  /** Count by the closing date (Won / Lost in the period) instead of the creation date. */
  closed?: boolean;
}

/** Filter value meaning "none recorded" (no source / no lost reason); the API reads it too. */
export const NO_VALUE = '(none)';

/** /admin/leads?… for a number on the dashboard (created, or closed, in `range`). */
export function leadsHref(range: Range, drill: Drill = {}): string {
  const params = new URLSearchParams();
  if (drill.status) params.set('status', drill.status);
  if (drill.agent) params.set('agent', drill.agent);
  if (drill.reached) params.set('reached', drill.reached);
  if (drill.source) params.set('source', drill.source);
  if (drill.lostReason) params.set('lostReason', drill.lostReason);
  params.set('from', range.from);
  params.set('to', range.to);
  params.set('dateField', drill.closed ? 'closedAt' : 'createdAt');
  return `/admin/leads?${params.toString()}`;
}

/** The range in the URL (?from&to), else the last 30 days. */
export function useRangeParam(): [Range, (r: Range) => void] {
  const [params, setParams] = useSearchParams();
  const from = params.get('from');
  const to = params.get('to');
  const range = isDateKey(from) && isDateKey(to) && from <= to ? { from, to } : presetRange('30d');
  const set = (r: Range) => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('from', r.from);
        next.set('to', r.to);
        return next;
      },
      { replace: true },
    );
  };
  return [range, set];
}

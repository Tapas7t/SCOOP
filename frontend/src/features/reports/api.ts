import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { client } from '../../lib/api/client';
import type { ApiSuccess } from '../../lib/api/types';
import { formatDuration, formatMoney } from '../../lib/format';
import type { ReportSummary } from '../dashboard/api';
import type { Range } from '../dashboard/drillDown';
import type { ReportMode } from './period';

export { useReportSummary, type AgentRow, type ReportSummary } from '../dashboard/api';

export interface ReportTrendBucket {
  key: string;
  label: string;
  leads: number;
  contacted: number;
  won: number;
  lost: number;
  wonValue?: number;
}

export interface ReportTrendsResult {
  available: boolean;
  granularity: 'day' | 'month';
  buckets: ReportTrendBucket[];
}

interface ReportTrendsApiPayload {
  granularity: 'day' | 'month';
  buckets: ReportTrendBucket[];
}

/**
 * Fetches time-series trend buckets from GET /reports/trends when available on the backend.
 * If the backend route is not yet deployed (404), returns { available: false, buckets: [] }
 * so the rest of the Reports page continues to render real /reports/summary data cleanly.
 */
export function useReportTrends(mode: ReportMode, range: Range, agentId?: string) {
  const granularity: 'day' | 'month' = mode === 'yearly' ? 'month' : 'day';
  const params = {
    granularity,
    from: range.from,
    to: range.to,
    ...(agentId ? { agentId } : {}),
  };

  return useQuery({
    queryKey: ['reports', 'trends', params],
    queryFn: async (): Promise<ReportTrendsResult> => {
      try {
        const res = await client.get<ApiSuccess<ReportTrendsApiPayload>>('/reports/trends', {
          params,
        });
        return {
          available: true,
          granularity: res.data.data.granularity,
          buckets: res.data.data.buckets,
        };
      } catch (error) {
        if (isAxiosError(error) && error.response?.status === 404) {
          return { available: false, granularity, buckets: [] };
        }
        throw error;
      }
    },
    placeholderData: keepPreviousData,
    retry: (failureCount, error) => {
      if (isAxiosError(error) && error.response?.status === 404) return false;
      return failureCount < 1;
    },
  });
}

type CsvCell = string | number | boolean | null | undefined;

function escapeCsvCell(value: CsvCell): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function toCsvLine(cells: CsvCell[]): string {
  return cells.map(escapeCsvCell).join(',');
}

/**
 * Generates and downloads a formula-safe CSV directly from verified ReportSummary
 * (and optional trend buckets) without inventing any metrics.
 */
export function downloadReportCsv(
  data: ReportSummary,
  options: {
    mode: ReportMode;
    periodLabel: string;
    currency: string;
    showDealValue: boolean;
    trends?: ReportTrendBucket[];
  },
): void {
  const lines: string[] = [];

  lines.push(
    toCsvLine([
      'Scoop Report',
      options.periodLabel,
      `${data.range.from} to ${data.range.to}`,
      data.range.timezone,
    ]),
  );
  lines.push('');

  lines.push(toCsvLine(['KPI Summary']));
  lines.push(
    toCsvLine([
      'Leads Created',
      'Open',
      'Won',
      ...(options.showDealValue ? ['Won Value'] : []),
      'Lost',
      'Conversion %',
      'Overdue Now',
      'Stale Now',
      'Needs Agent Now',
    ]),
  );
  lines.push(
    toCsvLine([
      data.totals.leads,
      data.totals.open,
      data.totals.won,
      ...(options.showDealValue ? [formatMoney(data.totals.wonValue, options.currency)] : []),
      data.totals.lost,
      data.totals.conversion === null ? '—' : `${String(data.totals.conversion)}%`,
      data.attention.overdue,
      data.attention.stale,
      data.attention.needsAssignment,
    ]),
  );
  lines.push('');

  if (options.trends && options.trends.length > 0) {
    lines.push(toCsvLine(['Trend Breakdown']));
    lines.push(toCsvLine(['Period', 'Leads', 'Contacted', 'Won', 'Lost']));
    for (const bucket of options.trends) {
      lines.push(
        toCsvLine([bucket.label, bucket.leads, bucket.contacted, bucket.won, bucket.lost]),
      );
    }
    lines.push('');
  }

  lines.push(toCsvLine(['Agent Performance']));
  lines.push(
    toCsvLine([
      'Agent',
      'Status',
      'Assigned',
      'Contacted',
      'Won',
      'Lost',
      'Conversion %',
      'Median First Contact',
      'Overdue Now',
    ]),
  );
  for (const agent of data.agents) {
    lines.push(
      toCsvLine([
        agent.name,
        agent.status ?? 'unassigned',
        agent.assigned,
        agent.contacted,
        agent.won,
        agent.lost,
        agent.conversion === null ? '—' : `${String(agent.conversion)}%`,
        formatDuration(agent.medianFirstContactMs),
        agent.overdue,
      ]),
    );
  }
  lines.push('');

  lines.push(toCsvLine(['Lead Source Performance']));
  lines.push(toCsvLine(['Source', 'Leads', 'Won', 'Won Rate %']));
  for (const src of data.bySource) {
    const rate = src.leads > 0 ? Math.round((src.won / src.leads) * 1000) / 10 : null;
    lines.push(
      toCsvLine([
        src.source ?? 'No source',
        src.leads,
        src.won,
        rate === null ? '—' : `${String(rate)}%`,
      ]),
    );
  }
  lines.push('');

  lines.push(toCsvLine(['Lost Reasons']));
  lines.push(toCsvLine(['Reason', 'Count']));
  for (const reason of data.byLostReason) {
    lines.push(toCsvLine([reason.reason ?? 'No reason given', reason.count]));
  }

  const csv = `\uFEFF${lines.join('\r\n')}`;
  const slug = options.periodLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `scoop-report-${options.mode}-${slug}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

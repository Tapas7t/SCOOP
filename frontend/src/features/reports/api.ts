import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { client } from '../../lib/api/client';
import type { ApiSuccess } from '../../lib/api/types';
import type { ReportSummary } from '../dashboard/api';
import type { Range } from '../dashboard/drillDown';
import type { LeadStatus } from '../leads/types';
import type { ReportMode } from './period';

export interface PeriodMetrics {
  cohort: {
    leadsCreated: number;
    contacted: number;
    qualified: number;
    wonNow: number;
    conversion: number | null;
  };
  outcomes: {
    won: number;
    lost: number;
    wonValue: number | null;
  };
  contactWork: {
    firstContactsMade: number;
    callsLogged: number;
    messagesLogged: number;
  };
  firstContact: {
    owned: number;
    medianResponseMs: number | null;
    responseNotMeasured: number;
  };
  firstContactSla: {
    met: number;
    missed: number;
    rate: number | null;
    notApplicable: number;
    notRecorded: number;
  };
  assignments: {
    received: number;
  };
}

export interface AgentDetailRow extends PeriodMetrics {
  agentId: string | null;
  name: string;
  status: 'active' | 'invited' | 'deactivated' | null;
  openNow: number;
  overdueNow: number;
}

export interface SourceRow {
  source: string | null;
  label: string;
  leadsCreated: number;
  wonNow: number;
  conversion: number | null;
  won: number;
  lost: number;
  wonValue: number | null;
  firstContactsOwned: number;
  slaMet: number;
  slaMissed: number;
  slaRate: number | null;
}

export interface PeriodDetail {
  timezone: string;
  asOf: string;
  boundaryNote: string;
  currency: { code: string; minorUnits: number };
  dealValue: { enabled: boolean; label: string };
  period: string;
  granularity: 'day' | 'month' | 'year';
  partial: boolean;
  start: string;
  end: string;
  filters: { agentId: string | null };
  totals: PeriodMetrics;
  funnel: { stage: 'new' | 'contacted' | 'qualified' | 'won'; count: number }[];
  byStatus: Record<LeadStatus, number>;
  agents: AgentDetailRow[];
  sources: SourceRow[];
  lostReasons: { reason: string | null; count: number }[];
  now: { asOf: string; overdue: number; stale: number; needsAssignment: number };
}

export interface ReportTrendBucket {
  key: string;
  label: string;
  partial?: boolean;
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

export type ReportExportKind = 'periods' | 'agents' | 'sources' | 'lostReasons';

/**
 * Fetches the single-source-of-truth monthly/yearly report from GET /reports/period-detail,
 * matching GET /reports/export.csv and GET /reports/trends.
 */
export function usePeriodDetail(periodKey: string, agentId?: string) {
  const params = {
    period: periodKey,
    ...(agentId ? { agentId } : {}),
  };

  return useQuery({
    queryKey: ['reports', 'period-detail', params],
    queryFn: async () =>
      (await client.get<ApiSuccess<PeriodDetail>>('/reports/period-detail', { params })).data.data,
    placeholderData: keepPreviousData,
  });
}

/** Adapts PeriodDetail into the ReportSummary shape expected by SummaryStrip and PipelinePanel. */
export function toSummaryView(detail: PeriodDetail, range: Range): ReportSummary {
  const open = detail.byStatus.new + detail.byStatus.contacted + detail.byStatus.qualified;
  return {
    range: { from: range.from, to: range.to, timezone: detail.timezone },
    totals: {
      leads: detail.totals.cohort.leadsCreated,
      open,
      won: detail.totals.outcomes.won,
      lost: detail.totals.outcomes.lost,
      wonValue: detail.totals.outcomes.wonValue ?? 0,
      conversion: detail.totals.cohort.conversion,
    },
    byStatus: detail.byStatus,
    funnel: detail.funnel,
    agents: [],
    bySource: [],
    byLostReason: detail.lostReasons,
    attention: {
      overdue: detail.now.overdue,
      stale: detail.now.stale,
      needsAssignment: detail.now.needsAssignment,
    },
  };
}

/**
 * Fetches time-series trend buckets from GET /reports/trends.
 * If the route returns 404, returns { available: false, buckets: [] } so period-detail
 * panels continue to render cleanly.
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

/**
 * Downloads a report CSV from GET /reports/export.csv using the exact backend query contract:
 * - report === 'periods': granularity ('month' | 'year'), from, to, optional agentId
 * - report === 'agents' | 'sources' | 'lostReasons': period ('YYYY-MM' | 'YYYY'), optional agentId
 */
export async function downloadReportCsv(options: {
  report: ReportExportKind;
  mode: ReportMode;
  periodKey: string;
  agentId?: string;
}): Promise<void> {
  const params =
    options.report === 'periods'
      ? {
          report: options.report,
          granularity: options.mode === 'yearly' ? 'year' : 'month',
          from: options.periodKey,
          to: options.periodKey,
          ...(options.agentId ? { agentId: options.agentId } : {}),
        }
      : {
          report: options.report,
          period: options.periodKey,
          ...(options.agentId ? { agentId: options.agentId } : {}),
        };

  try {
    const res = await client.get<Blob>('/reports/export.csv', {
      params,
      responseType: 'blob',
    });
    const disposition = String(res.headers['content-disposition'] ?? '');
    const fileName =
      /filename="([^"]+)"/.exec(disposition)?.[1] ??
      `scoop-report-${options.report}-${options.periodKey}.csv`;
    const rawBlob =
      res.data instanceof Blob
        ? res.data
        : new Blob([String(res.data)], { type: 'text/csv;charset=utf-8' });
    const head = new Uint8Array(await rawBlob.slice(0, 3).arrayBuffer());
    const hasBom = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf;
    const csvBlob = hasBom
      ? new Blob([rawBlob], { type: 'text/csv;charset=utf-8' })
      : new Blob(['\uFEFF', rawBlob], { type: 'text/csv;charset=utf-8' });

    const url = URL.createObjectURL(csvBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  } catch (error) {
    if (isAxiosError(error) && error.response) {
      const raw = error.response.data as unknown;
      if (raw instanceof Blob) {
        try {
          error.response.data = JSON.parse(await raw.text()) as unknown;
        } catch {
          // Not JSON: toApiError reports a generic failure.
        }
      } else if (typeof raw === 'string') {
        try {
          error.response.data = JSON.parse(raw) as unknown;
        } catch {
          // Not JSON: toApiError reports a generic failure.
        }
      }
    }
    throw error;
  }
}

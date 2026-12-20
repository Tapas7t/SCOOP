import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { client } from '../../lib/api/client';
import type { ApiSuccess } from '../../lib/api/types';
import type { Range } from '../dashboard/drillDown';
import type { ReportMode } from './period';

export { useReportSummary, type AgentRow, type ReportSummary } from '../dashboard/api';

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
 * Fetches time-series trend buckets from GET /reports/trends.
 * If the route returns 404, returns { available: false, buckets: [] } so /reports/summary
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
    const res = await client.get<string>('/reports/export.csv', {
      params,
      responseType: 'text',
    });
    const disposition = String(res.headers['content-disposition'] ?? '');
    const fileName =
      /filename="([^"]+)"/.exec(disposition)?.[1] ??
      `scoop-report-${options.report}-${options.periodKey}.csv`;
    const url = URL.createObjectURL(new Blob([res.data], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  } catch (error) {
    if (isAxiosError(error) && typeof error.response?.data === 'string') {
      try {
        error.response.data = JSON.parse(error.response.data) as unknown;
      } catch {
        // Not JSON: toApiError reports a generic failure.
      }
    }
    throw error;
  }
}

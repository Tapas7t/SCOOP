import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { client } from '../../lib/api/client';
import type { ApiSuccess } from '../../lib/api/types';
import type { LeadStatus } from '../leads/types';

export interface AgentRow {
  agentId: string | null;
  name: string;
  status: 'active' | 'invited' | 'deactivated' | null;
  assigned: number;
  contacted: number;
  won: number;
  lost: number;
  conversion: number | null;
  /** Median WORKING time from assignment to first contact, recorded at that contact. */
  medianFirstContactMs: number | null;
  /** First contacts without a recorded response time (older leads); not in the median. */
  medianFirstContactNotMeasured?: number;
  /** Right now: the agent's leads flagged Overdue. */
  overdue: number;
}

export interface ReportSummary {
  range: { from: string; to: string; timezone: string };
  totals: {
    leads: number;
    open: number;
    won: number;
    lost: number;
    wonValue: number;
    conversion: number | null;
  };
  byStatus: Record<LeadStatus, number>;
  funnel: { stage: 'new' | 'contacted' | 'qualified' | 'won'; count: number }[];
  agents: AgentRow[];
  bySource: { source: string | null; leads: number; won: number }[];
  byLostReason: { reason: string | null; count: number }[];
  /** Right now, whatever the date range: leads that need action (PRD SLA, REP-3). */
  attention: { overdue: number; stale: number; needsAssignment: number };
}

/** The agent's own stats card (PRD REP-5), counted by the server in the business time zone. */
export interface MyStats {
  callsToday: number;
  followUpsDue: number;
  wonThisMonth: number;
  wonValueThisMonth: number;
}

export function useMyStats() {
  return useQuery({
    queryKey: ['reports', 'me'],
    queryFn: async () => (await client.get<ApiSuccess<MyStats>>('/reports/me')).data.data,
  });
}

export function useReportSummary(range: { from: string; to: string } | null, agentId?: string) {
  const params = { ...(range ?? {}), ...(agentId ? { agentId } : {}) };
  return useQuery({
    queryKey: ['reports', 'summary', params],
    queryFn: async () =>
      (await client.get<ApiSuccess<ReportSummary>>('/reports/summary', { params })).data.data,
    placeholderData: keepPreviousData,
  });
}

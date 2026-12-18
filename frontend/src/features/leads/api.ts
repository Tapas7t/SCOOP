// Lead endpoints (backend/src/modules/leads) as TanStack Query hooks.
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { client } from '../../lib/api/client';
import type { ApiSuccess, Paginated } from '../../lib/api/types';
import type { Activity, ContactOutcome, Lead, LeadInput, LeadQuery, LeadStatus } from './types';

export const leadsKey = ['leads'] as const;
const leadKey = (id: string) => ['lead', id] as const;
const activitiesKey = (id: string) => ['lead', id, 'activities'] as const;

const path = (id: string) => `/leads/${encodeURIComponent(id)}`;

export async function fetchLeads(query: LeadQuery): Promise<Paginated<Lead>> {
  return (await client.get<Paginated<Lead>>('/leads', { params: query })).data;
}

export function useLeads(query: LeadQuery) {
  return useQuery({
    queryKey: [...leadsKey, query],
    queryFn: () => fetchLeads(query),
    placeholderData: keepPreviousData,
  });
}

/** "Load more" lists for the agent's phone screen. */
export function useInfiniteLeads(query: Omit<LeadQuery, 'page'>, enabled = true) {
  return useInfiniteQuery({
    enabled,
    queryKey: [...leadsKey, 'infinite', query],
    queryFn: ({ pageParam }) => fetchLeads({ ...query, page: pageParam }),
    initialPageParam: 1,
    getNextPageParam: (last) =>
      last.pagination.page < last.pagination.totalPages ? last.pagination.page + 1 : undefined,
  });
}

export function useLead(id: string) {
  return useQuery({
    queryKey: leadKey(id),
    queryFn: async () => (await client.get<ApiSuccess<Lead>>(path(id))).data.data,
  });
}

interface ActivityPage {
  data: Activity[];
  pagination: { limit: number; nextCursor: string | null };
}

export function useActivities(id: string) {
  return useInfiniteQuery({
    queryKey: activitiesKey(id),
    queryFn: async ({ pageParam }) =>
      (
        await client.get<ActivityPage>(`${path(id)}/activities`, {
          params: { limit: 20, ...(pageParam ? { cursor: pageParam } : {}) },
        })
      ).data,
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.pagination.nextCursor,
  });
}

/** After any lead change: refresh lists, the lead and its timeline. */
function useLeadMutation<TInput, TResult>(
  fn: (input: TInput) => Promise<TResult>,
  leadId?: (input: TInput, result: TResult) => string | undefined,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (result, input) => {
      const id = leadId?.(input, result);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: leadsKey }),
        queryClient.invalidateQueries({ queryKey: ['team'] }),
        queryClient.invalidateQueries({ queryKey: ['reports'] }),
        ...(id ? [queryClient.invalidateQueries({ queryKey: leadKey(id) })] : []),
      ]);
    },
  });
}

export function useCreateLead() {
  return useLeadMutation(
    async (input: LeadInput & { name: string }) =>
      (await client.post<ApiSuccess<Lead>>('/leads', input)).data.data,
  );
}

export function useUpdateLead() {
  return useLeadMutation(
    async ({ id, ...input }: LeadInput & { id: string }) =>
      (await client.patch<ApiSuccess<Lead>>(path(id), input)).data.data,
    (input) => input.id,
  );
}

export function useChangeStatus() {
  return useLeadMutation(
    async ({
      id,
      ...input
    }: {
      id: string;
      status: LeadStatus;
      lostReason?: string;
      wonValue?: number;
      note?: string;
    }) => (await client.post<ApiSuccess<Lead>>(`${path(id)}/status`, input)).data.data,
    (input) => input.id,
  );
}

export type LogInput =
  | { type: 'call' | 'whatsapp'; outcome: ContactOutcome; note?: string }
  | { type: 'note'; note: string };

export function useLogActivity() {
  return useLeadMutation(
    async ({ id, ...input }: LogInput & { id: string }) =>
      (
        await client.post<ApiSuccess<{ activity: Activity; lead: Lead }>>(
          `${path(id)}/activities`,
          input,
        )
      ).data.data,
    (input) => input.id,
  );
}

/** Edit the note on a timeline entry (its author, first 15 minutes). */
export function useEditNote() {
  return useLeadMutation(
    async ({ leadId, activityId, note }: { leadId: string; activityId: string; note: string }) =>
      (
        await client.patch<ApiSuccess<{ activity: Activity; lead: Lead }>>(
          `${path(leadId)}/activities/${activityId}/note`,
          { note },
        )
      ).data.data,
    (input) => input.leadId,
  );
}

/** Delete the note on a timeline entry (its author in the first 15 minutes, or an admin). */
export function useDeleteNote() {
  return useLeadMutation(
    async ({ leadId, activityId }: { leadId: string; activityId: string }) =>
      (
        await client.delete<ApiSuccess<{ activity: Activity; lead: Lead }>>(
          `${path(leadId)}/activities/${activityId}/note`,
        )
      ).data.data,
    (input) => input.leadId,
  );
}

export function useAssignLeads() {
  return useLeadMutation(
    async (input: { leadIds: string[]; agentId: string }) =>
      (
        await client.post<
          ApiSuccess<{
            assigned: number;
            unchanged: number;
            notFound: number;
            leftover: number;
            perAgent: { agentId: string; name: string; count: number }[];
          }>
        >('/leads/assign', input)
      ).data.data,
    (input) => (input.leadIds.length === 1 ? input.leadIds[0] : undefined),
  );
}

export function useDeleteLead() {
  return useLeadMutation(async (id: string) => {
    await client.delete(path(id));
  });
}

/**
 * Downloads the filtered leads as CSV (PRD REP-6, admins only, 5 per hour per business).
 * Fetched as text so a JSON error (e.g. the hourly limit) can still be read.
 */
export async function downloadLeadsCsv(query: Omit<LeadQuery, 'page' | 'limit'>): Promise<void> {
  try {
    const res = await client.get<string>('/leads/export', { params: query, responseType: 'text' });
    const disposition = String(res.headers['content-disposition'] ?? '');
    const fileName = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'scoop-leads.csv';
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

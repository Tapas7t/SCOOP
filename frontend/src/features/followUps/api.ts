import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { client } from '../../lib/api/client';
import type { ApiSuccess, Paginated } from '../../lib/api/types';

export interface FollowUp {
  id: string;
  leadId: string;
  lead: {
    id: string;
    name: string;
    phoneE164: string | null;
    status: string;
    doNotCall: boolean;
  } | null;
  agent: { id: string; name: string };
  dueAt: string;
  note: string | null;
  status: 'pending' | 'done' | 'cancelled';
  overdue: boolean;
  completedAt: string | null;
  createdAt: string;
}

export interface FollowUpQuery {
  when: 'today' | 'overdue' | 'upcoming' | 'all';
  page?: number;
  limit?: number;
  leadId?: string;
}

const key = ['follow-ups'] as const;

export function useFollowUps(query: FollowUpQuery, enabled = true) {
  return useQuery({
    queryKey: [...key, query],
    queryFn: async () =>
      (await client.get<Paginated<FollowUp>>('/follow-ups', { params: query })).data,
    enabled,
  });
}

function useFollowUpMutation<TInput>(fn: (input: TInput) => Promise<FollowUp>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (followUp) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: key }),
        queryClient.invalidateQueries({ queryKey: ['leads'] }),
        queryClient.invalidateQueries({ queryKey: ['reports'] }),
        queryClient.invalidateQueries({ queryKey: ['lead', followUp.leadId] }),
      ]);
    },
  });
}

export function useScheduleFollowUp() {
  return useFollowUpMutation(
    async ({ leadId, ...input }: { leadId: string; dueAt: string; note?: string }) =>
      (
        await client.post<ApiSuccess<FollowUp>>(
          `/leads/${encodeURIComponent(leadId)}/follow-up`,
          input,
        )
      ).data.data,
  );
}

export function useCloseFollowUp() {
  return useFollowUpMutation(
    async ({ id, ...input }: { id: string; action: 'done' | 'cancel'; note?: string }) =>
      (await client.patch<ApiSuccess<FollowUp>>(`/follow-ups/${encodeURIComponent(id)}`, input))
        .data.data,
  );
}

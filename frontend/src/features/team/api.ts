// Team endpoints (backend/src/modules/team) as TanStack Query hooks.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { client } from '../../lib/api/client';
import type { ApiSuccess, Paginated } from '../../lib/api/types';
import type { UserRole } from '../auth/types';
import type { TeamMember, TeamQuery, UpdateMemberInput } from './types';

const teamKey = ['team'] as const;

export function useTeam(query: TeamQuery) {
  return useQuery({
    queryKey: [...teamKey, query],
    queryFn: async () => (await client.get<Paginated<TeamMember>>('/team', { params: query })).data,
    placeholderData: keepPreviousData,
  });
}

/** Active agents, for assignment and handover pickers (first 100). */
export function useActiveAgents(enabled = true) {
  return useQuery({
    queryKey: [...teamKey, 'active-agents'],
    queryFn: async () =>
      (
        await client.get<Paginated<TeamMember>>('/team', {
          params: { role: 'agent', status: 'active', limit: 100 },
        })
      ).data.data,
    enabled,
    staleTime: 60_000,
  });
}

export function useTeamMember(id: string | null) {
  return useQuery({
    queryKey: [...teamKey, 'member', id],
    queryFn: async () =>
      (await client.get<ApiSuccess<TeamMember>>(`/team/${encodeURIComponent(id ?? '')}`)).data.data,
    enabled: id !== null && /^[0-9a-f]{24}$/i.test(id),
    staleTime: 60_000,
  });
}

export interface MemberActivity {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  lead: { id: string; name: string; deleted: boolean } | null;
  createdAt: string;
}

export function useMemberActivity(id: string, limit = 15) {
  return useQuery({
    queryKey: [...teamKey, 'member', id, 'activity', limit],
    queryFn: async () =>
      (
        await client.get<ApiSuccess<MemberActivity[]>>(`/team/${encodeURIComponent(id)}/activity`, {
          params: { limit },
        })
      ).data.data,
  });
}

function useTeamMutation<TInput, TResult>(
  fn: (input: TInput) => Promise<TResult>,
  options: { gcTime?: number } = {},
) {
  const queryClient = useQueryClient();
  return useMutation({
    ...options,
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: teamKey }),
        queryClient.invalidateQueries({ queryKey: ['leads'] }),
      ]);
    },
  });
}

export function useInviteMember() {
  return useTeamMutation(
    async (input: { email: string; name: string; role: UserRole }) =>
      (
        await client.post<
          ApiSuccess<{ member: TeamMember; inviteEmailSent: boolean; resent: boolean }>
        >('/team/invites', input)
      ).data.data,
  );
}

export interface CreateMemberInput {
  name: string;
  phone: string;
  email?: string;
  role: UserRole;
  temporaryPassword: string;
}

/**
 * TEAM-6: an active member with a temporary password (no invite email). gcTime 0: the input holds
 * that password, so it is dropped as soon as the caller resets or unmounts.
 */
export function useCreateMember() {
  return useTeamMutation(
    async (input: CreateMemberInput) =>
      (await client.post<ApiSuccess<TeamMember>>('/team/members', input)).data.data,
    { gcTime: 0 },
  );
}

export function useUpdateMember() {
  return useTeamMutation(
    async ({ id, ...input }: UpdateMemberInput & { id: string }) =>
      (await client.patch<ApiSuccess<TeamMember>>(`/team/${encodeURIComponent(id)}`, input)).data
        .data,
  );
}

export function useDeactivateMember() {
  return useTeamMutation(
    async ({ id, handover }: { id: string; handover: string }) =>
      (
        await client.post<ApiSuccess<{ member: TeamMember; leadsMoved: number }>>(
          `/team/${encodeURIComponent(id)}/deactivate`,
          { handover },
        )
      ).data.data,
  );
}

export async function setMyAvailability(availability: 'available' | 'away'): Promise<void> {
  await client.patch('/users/me/availability', { availability });
}

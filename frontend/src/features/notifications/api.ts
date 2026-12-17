import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { client } from '../../lib/api/client';
import type { ApiSuccess, Paginated } from '../../lib/api/types';

export interface AppNotification {
  id: string;
  type: 'follow_up_due' | 'no_eligible_agent' | 'import_finished';
  title: string;
  body: string | null;
  leadId: string | null;
  importId: string | null;
  readAt: string | null;
  createdAt: string;
}

type NotificationPage = Paginated<AppNotification> & { unreadCount: number };

const key = ['notifications'] as const;

/** Latest notifications; polled so follow-up reminders show up within half a minute. */
export function useNotifications() {
  return useQuery({
    queryKey: key,
    queryFn: async () =>
      (await client.get<NotificationPage>('/notifications', { params: { limit: 15 } })).data,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
}

export function useMarkRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { ids: string[] } | { all: true }) =>
      (
        await client.post<ApiSuccess<{ updated: number; unreadCount: number }>>(
          '/notifications/read',
          input,
        )
      ).data.data,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: key });
    },
  });
}

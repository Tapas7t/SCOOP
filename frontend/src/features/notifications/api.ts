import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { client } from '../../lib/api/client';
import { pollWhenOffline } from '../../lib/realtime/socket';
import type { ApiSuccess, Paginated } from '../../lib/api/types';

export interface AppNotification {
  id: string;
  type:
    | 'follow_up_due'
    | 'no_eligible_agent'
    | 'import_finished'
    | 'lead_overdue'
    | 'lead_stale'
    | 'lead_assigned';
  title: string;
  body: string | null;
  leadId: string | null;
  importId: string | null;
  readAt: string | null;
  createdAt: string;
}

type NotificationPage = Paginated<AppNotification> & { unreadCount: number };

const key = ['notifications'] as const;

/** Latest notifications. Live updates refresh them; every 30 s while the live connection is down. */
export function useNotifications() {
  return useQuery({
    queryKey: key,
    queryFn: async () =>
      (await client.get<NotificationPage>('/notifications', { params: { limit: 15 } })).data,
    refetchInterval: pollWhenOffline(30_000),
    refetchOnWindowFocus: true,
  });
}

/** One page of the full list (the Notifications page). Shares the key prefix, so marking
 *  read refreshes the bell and the page together. */
export function useNotificationPage(query: { page: number; unread: boolean }) {
  return useQuery({
    queryKey: [...key, 'page', query],
    queryFn: async () =>
      (
        await client.get<NotificationPage>('/notifications', {
          params: { page: query.page, limit: 20, ...(query.unread ? { unread: true } : {}) },
        })
      ).data,
    placeholderData: (previous) => previous,
    refetchInterval: pollWhenOffline(30_000),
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

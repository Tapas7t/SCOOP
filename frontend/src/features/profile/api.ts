import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { client } from '../../lib/api/client';
import type { ApiSuccess } from '../../lib/api/types';

/** One signed-in browser or phone (GET /auth/sessions). */
export interface SignInSession {
  id: string;
  userAgent: string | null;
  ip: string | null;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  /** The session this request came from. */
  current: boolean;
}

const sessionsKey = ['me', 'sessions'] as const;

export function useSessions() {
  return useQuery({
    queryKey: sessionsKey,
    queryFn: async () =>
      (await client.get<ApiSuccess<SignInSession[]>>('/auth/sessions')).data.data,
  });
}

/** Signs one or more other devices out. Never the current one (that's Log out). */
export function useSignOutDevices() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      await Promise.all(ids.map((id) => client.delete(`/auth/sessions/${encodeURIComponent(id)}`)));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: sessionsKey }),
  });
}

/** Saves GET /users/me/export as scoop-my-data.json. */
export async function downloadMyData(): Promise<void> {
  const res = await client.get<Blob>('/users/me/export', { responseType: 'blob' });
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'scoop-my-data.json';
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Emails the signed-in person a link to set a new password (the forgot-password flow). */
export async function emailMeResetLink(email: string): Promise<string> {
  const res = await client.post<ApiSuccess<{ message: string }>>('/auth/forgot-password', {
    email,
  });
  return res.data.data.message;
}

/** PATCH /users/me: your own name and phone (null removes it). */
export async function updateMyProfile(input: {
  name?: string;
  phone?: string | null;
}): Promise<{ name: string; phone: string | null }> {
  return (
    await client.patch<ApiSuccess<{ name: string; phone: string | null }>>('/users/me', input)
  ).data.data;
}

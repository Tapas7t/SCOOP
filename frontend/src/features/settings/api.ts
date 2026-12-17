import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { client } from '../../lib/api/client';
import type { ApiSuccess } from '../../lib/api/types';

export interface BusinessSettings {
  name: string;
  timezone: string;
  country: string;
  currency: string;
  leadSources: string[];
  lostReasons: string[];
  openLeadCap: number | null;
}

const key = ['settings'] as const;

export function useSettings() {
  return useQuery({
    queryKey: key,
    queryFn: async () => (await client.get<ApiSuccess<BusinessSettings>>('/settings')).data.data,
  });
}

export function useUpdateSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { openLeadCap: number | null }) =>
      (await client.patch<ApiSuccess<BusinessSettings>>('/settings', input)).data.data,
    onSuccess: (data) => {
      queryClient.setQueryData(key, data);
    },
  });
}

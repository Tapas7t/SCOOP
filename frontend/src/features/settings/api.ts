import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { client } from '../../lib/api/client';
import type { ApiSuccess } from '../../lib/api/types';

/** Response-time rules (PRD SLA-1..SLA-4). Days: 0 = Sunday … 6 = Saturday. */
export interface RuleSettings {
  firstContactHours: number;
  staleDays: number;
  autoReassign: { enabled: boolean; afterHours: number };
  workingHours: { days: number[]; start: string; end: string };
}

export interface BusinessSettings {
  name: string;
  timezone: string;
  country: string;
  currency: string;
  leadSources: string[];
  lostReasons: string[];
  openLeadCap: number | null;
  rules: RuleSettings;
}

export interface SettingsUpdate {
  openLeadCap?: number | null;
  rules?: Partial<RuleSettings>;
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
    mutationFn: async (input: SettingsUpdate) =>
      (await client.patch<ApiSuccess<BusinessSettings>>('/settings', input)).data.data,
    onSuccess: (data) => {
      queryClient.setQueryData(key, data);
    },
  });
}

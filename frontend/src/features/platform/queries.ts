import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Paginated } from '../../lib/api/types';
import {
  createTenant,
  getPlatformSettings,
  getTenant,
  listTenants,
  resendInvite,
  updateSignupMode,
  updateTenantStatus,
} from './api';
import type {
  CreateTenantInput,
  DecisionResult,
  SignupMode,
  TenantListItem,
  TenantStatus,
} from './types';

export const tenantsKey = ['platform', 'tenants'] as const;

export function useTenants(page: number, limit = 20, status?: TenantStatus, search = '') {
  const filters = { page, limit, status: status ?? 'all', search };
  return useQuery({
    queryKey: [...tenantsKey, filters],
    queryFn: () =>
      listTenants({ page, limit, ...(status ? { status } : {}), ...(search ? { search } : {}) }),
    // The last rows stay while another page loads, but never under another status's heading.
    placeholderData: (previous, query) => {
      const last = query?.queryKey[2] as typeof filters | undefined;
      return last?.status === filters.status ? previous : undefined;
    },
  });
}

/**
 * Queries exact server totals via pagination.total (limit=1) so overview metrics never
 * miscount from a single paginated page.
 */
export function usePlatformOverviewCounts() {
  const total = useQuery({
    queryKey: [...tenantsKey, 'count', 'all'],
    queryFn: () => listTenants({ page: 1, limit: 1 }),
  });
  const active = useQuery({
    queryKey: [...tenantsKey, 'count', 'active'],
    queryFn: () => listTenants({ page: 1, limit: 1, status: 'active' }),
  });
  const suspended = useQuery({
    queryKey: [...tenantsKey, 'count', 'suspended'],
    queryFn: () => listTenants({ page: 1, limit: 1, status: 'suspended' }),
  });
  return { total, active, suspended };
}

/** One business, asked for every time it is opened and kept current after every action. */
export function useTenant(row: TenantListItem | null) {
  const id = row?.id ?? '';
  return useQuery({
    queryKey: [...tenantsKey, 'one', id],
    queryFn: () => getTenant(id),
    enabled: row !== null,
    refetchOnMount: 'always',
  });
}

export function useCreateTenant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTenantInput) => createTenant(input),
    // After a failure too: a lost response may hide a business that was created. Not awaited, so
    // the result shows at once.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: tenantsKey });
    },
  });
}

export function useResendInvite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { tenantId: string; userId: string }) =>
      resendInvite(input.tenantId, input.userId),
    // After a refusal too: the admin may have joined in the meantime.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: tenantsKey });
    },
  });
}

export function useUpdateTenantStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; status: 'active' | 'suspended' }) =>
      updateTenantStatus(input.id, input.status),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tenantsKey }),
  });
}

/** The approval queue: businesses that signed up and wait for a decision (AUTH-10). */
export function usePendingTenants() {
  return useQuery({
    queryKey: [...tenantsKey, 'pending'],
    queryFn: () => listTenants({ page: 1, limit: 100, status: 'pending' }),
  });
}

/**
 * Shows a decided business's new status everywhere at once, before the lists are fetched again
 * (and even if fetching them fails).
 */
export async function applyDecision(
  queryClient: QueryClient,
  row: TenantListItem,
  decided: DecisionResult['tenant'],
): Promise<void> {
  // An answer still on its way was read before the decision: don't let it bring the old status back.
  await queryClient.cancelQueries({ queryKey: tenantsKey });
  const { status } = decided;
  queryClient.setQueryData<TenantListItem>([...tenantsKey, 'one', row.id], (old) => ({
    ...(old ?? row),
    status,
  }));
  queryClient.setQueriesData<Paginated<TenantListItem> | TenantListItem>(
    { queryKey: tenantsKey },
    (old) =>
      old && 'pagination' in old
        ? { ...old, data: old.data.map((t) => (t.id === row.id ? { ...t, status } : t)) }
        : old,
  );
}

const settingsKey = ['platform', 'settings'] as const;

export function usePlatformSettings() {
  return useQuery({ queryKey: settingsKey, queryFn: getPlatformSettings });
}

export function useUpdateSignupMode() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (mode: SignupMode) => updateSignupMode(mode),
    onSuccess: (data) => {
      queryClient.setQueryData(settingsKey, data);
    },
  });
}

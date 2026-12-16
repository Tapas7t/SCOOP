import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createTenant, listTenants, updateTenantStatus } from './api';
import type { CreateTenantInput } from './types';

const tenantsKey = ['platform', 'tenants'] as const;

export function useTenants(page: number, limit = 20) {
  return useQuery({
    queryKey: [...tenantsKey, { page, limit }],
    queryFn: () => listTenants({ page, limit }),
    placeholderData: keepPreviousData,
  });
}

export function useCreateTenant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTenantInput) => createTenant(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tenantsKey }),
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

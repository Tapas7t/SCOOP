import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  approveTenant,
  createTenant,
  getPlatformSettings,
  listTenants,
  rejectTenant,
  updateSignupMode,
  updateTenantStatus,
} from './api';
import type { CreateTenantInput, SignupMode } from './types';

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

/** The approval queue: businesses that signed up and wait for a decision (AUTH-10). */
export function usePendingTenants() {
  return useQuery({
    queryKey: [...tenantsKey, 'pending'],
    queryFn: () => listTenants({ page: 1, limit: 100, status: 'pending' }),
  });
}

export function useApproveTenant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => approveTenant(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tenantsKey }),
  });
}

export function useRejectTenant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; reason: string }) => rejectTenant(input.id, input.reason),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tenantsKey }),
  });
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

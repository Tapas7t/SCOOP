// Platform owner endpoints (backend/src/modules/platform/platform.routes.ts).
import { PLATFORM_LOGIN_PATH, platformClient } from '../../lib/api/platformClient';
import type { ApiSuccess, Paginated, TokenResponse } from '../../lib/api/types';
import type { CreateTenantInput, CreateTenantResult, PlatformAdmin, TenantListItem } from './types';

export async function platformLogin(
  email: string,
  password: string,
  code: string,
): Promise<TokenResponse & { admin: PlatformAdmin }> {
  const res = await platformClient.post<ApiSuccess<TokenResponse & { admin: PlatformAdmin }>>(
    PLATFORM_LOGIN_PATH,
    { email, password, code },
  );
  return res.data.data;
}

export async function listTenants(params: {
  page: number;
  limit: number;
}): Promise<Paginated<TenantListItem>> {
  const res = await platformClient.get<Paginated<TenantListItem>>('/platform/tenants', { params });
  return res.data;
}

export async function createTenant(input: CreateTenantInput): Promise<CreateTenantResult> {
  const res = await platformClient.post<ApiSuccess<CreateTenantResult>>('/platform/tenants', input);
  return res.data.data;
}

export async function updateTenantStatus(
  id: string,
  status: 'active' | 'suspended',
): Promise<{ sessionsRevoked: number }> {
  const res = await platformClient.patch<ApiSuccess<{ sessionsRevoked: number }>>(
    `/platform/tenants/${encodeURIComponent(id)}`,
    { status },
  );
  return res.data.data;
}

// Platform owner endpoints (backend/src/modules/platform/platform.routes.ts).
import { PLATFORM_LOGIN_PATH, platformClient } from '../../lib/api/platformClient';
import type { ApiSuccess, Paginated, TokenResponse } from '../../lib/api/types';
import type {
  CreateTenantInput,
  CreateTenantResult,
  DecisionResult,
  InviteResult,
  PlatformAdmin,
  SignupMode,
  TenantListItem,
  TenantStatus,
} from './types';

/** These wait for the email service, which may take up to 15 s to answer. */
const SENDS_EMAIL = { timeout: 30_000 };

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

/** After a page reload: the session of the sign-in made in this browser, if it still holds. */
export async function restorePlatformSession(): Promise<TokenResponse & { admin: PlatformAdmin }> {
  const res =
    await platformClient.post<ApiSuccess<TokenResponse & { admin: PlatformAdmin }>>(
      '/platform/auth/session',
    );
  return res.data.data;
}

/** Ends this owner's tokens on the server. Takes the token: the store is cleared by then. */
export async function platformLogout(token: string): Promise<void> {
  await platformClient.post('/platform/auth/logout', undefined, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

export async function listTenants(params: {
  page: number;
  limit: number;
  status?: TenantStatus;
  /** Part of the name, slug or time zone; over all pages. */
  search?: string;
}): Promise<Paginated<TenantListItem>> {
  const res = await platformClient.get<Paginated<TenantListItem>>('/platform/tenants', { params });
  return res.data;
}

export async function getTenant(id: string): Promise<TenantListItem> {
  const res = await platformClient.get<ApiSuccess<TenantListItem>>(
    `/platform/tenants/${encodeURIComponent(id)}`,
  );
  return res.data.data;
}

/** A new link for an admin who hasn't joined yet; the earlier link stops working. */
export async function resendInvite(tenantId: string, userId: string): Promise<InviteResult> {
  const res = await platformClient.post<ApiSuccess<InviteResult>>(
    `/platform/tenants/${encodeURIComponent(tenantId)}/admins/${encodeURIComponent(userId)}/resend-invite`,
    undefined,
    SENDS_EMAIL,
  );
  return res.data.data;
}

export async function createTenant(input: CreateTenantInput): Promise<CreateTenantResult> {
  const res = await platformClient.post<ApiSuccess<CreateTenantResult>>(
    '/platform/tenants',
    input,
    SENDS_EMAIL,
  );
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

/**
 * AUTH-10: approve a signed-up business. The owner is emailed. Refused if its status is no
 * longer `expectedStatus`, the one shown here.
 */
export async function approveTenant(
  id: string,
  expectedStatus: TenantStatus,
): Promise<DecisionResult> {
  const res = await platformClient.post<ApiSuccess<DecisionResult>>(
    `/platform/tenants/${encodeURIComponent(id)}/approve`,
    { expectedStatus },
    SENDS_EMAIL,
  );
  return res.data.data;
}

/** AUTH-10: reject a pending signup; the optional reason goes in the email to the owner. */
export async function rejectTenant(id: string, reason: string): Promise<DecisionResult> {
  const res = await platformClient.post<ApiSuccess<DecisionResult>>(
    `/platform/tenants/${encodeURIComponent(id)}/reject`,
    reason ? { reason } : {},
    SENDS_EMAIL,
  );
  return res.data.data;
}

export async function getPlatformSettings(): Promise<{ signupMode: SignupMode }> {
  const res =
    await platformClient.get<ApiSuccess<{ signupMode: SignupMode }>>('/platform/settings');
  return res.data.data;
}

export async function updateSignupMode(
  signupMode: SignupMode,
): Promise<{ signupMode: SignupMode }> {
  const res = await platformClient.patch<ApiSuccess<{ signupMode: SignupMode }>>(
    '/platform/settings',
    { signupMode },
  );
  return res.data.data;
}

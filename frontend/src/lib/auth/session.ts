// Tenant-session refresh, shared by app bootstrap and the 401 interceptor.
import { refreshClient } from '../api/refreshClient';
import type { ApiSuccess, TokenResponse } from '../api/types';
import { tenantTokenStore } from './tokenStore';

let inFlight: Promise<string> | null = null;

/**
 * POST /auth/refresh, single flight: concurrent callers share one request. This matters: the
 * server rotates the refresh token, and sending the same (now old) cookie twice is treated as
 * token theft, revoking every session.
 */
export function refreshAccessToken(): Promise<string> {
  inFlight ??= refreshClient
    .post<ApiSuccess<TokenResponse>>('/auth/refresh')
    .then((response) => {
      const token = response.data.data.accessToken;
      tenantTokenStore.set(token);
      return token;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

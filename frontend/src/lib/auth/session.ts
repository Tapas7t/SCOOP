// Tenant-session refresh, shared by app bootstrap and the 401 interceptor.
import { isAxiosError } from 'axios';
import { refreshClient } from '../api/refreshClient';
import type { ApiSuccess, TokenResponse } from '../api/types';
import { tenantTokenStore } from './tokenStore';

/** One refresh at a time across every tab of this site (Web Locks API). */
export const REFRESH_LOCK_NAME = 'scoop:tenant-refresh';
/** Wait before retrying a refresh whose response never arrived. */
export const REFRESH_RETRY_DELAY_MS = 500;

let inFlight: Promise<string> | null = null;

/**
 * Runs fn while holding the cross-tab refresh lock. The server rotates the refresh token (one
 * cookie shared by all tabs), so two tabs refreshing at once would send the same cookie twice.
 * Browsers without the Web Locks API run fn directly; the server's short grace window covers them.
 */
function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  // `locks` is missing in older browsers and in jsdom, whatever lib.dom says.
  return locks ? locks.request(REFRESH_LOCK_NAME, fn) : fn();
}

/** No response at all (network drop, timeout): the server may have rotated the cookie anyway. */
function responseLost(error: unknown): boolean {
  return isAxiosError(error) && error.response === undefined;
}

async function postRefresh(): Promise<string> {
  const response = await refreshClient.post<ApiSuccess<TokenResponse>>('/auth/refresh');
  return response.data.data.accessToken;
}

/**
 * POST /auth/refresh, single flight: concurrent callers in this tab share one request, and tabs
 * take turns through a lock. This matters: the server rotates the refresh token, and replaying
 * an old cookie outside its short grace window is treated as token theft, revoking every
 * session. A request whose response is lost is retried once, inside that window.
 */
export function refreshAccessToken(): Promise<string> {
  inFlight ??= withRefreshLock(async () => {
    let token: string;
    try {
      token = await postRefresh();
    } catch (error) {
      if (!responseLost(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, REFRESH_RETRY_DELAY_MS));
      token = await postRefresh();
    }
    tenantTokenStore.set(token);
    return token;
  }).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

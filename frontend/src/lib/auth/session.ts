// Tenant-session refresh, shared by app bootstrap and the 401 interceptor.
import { isAxiosError } from 'axios';
import { rateLimitDelayMs } from '../api/errors';
import { refreshClient } from '../api/refreshClient';
import type { ApiSuccess, TokenResponse } from '../api/types';
import { tenantTokenStore } from './tokenStore';

/** One refresh at a time across every tab of this site (Web Locks API). */
export const REFRESH_LOCK_NAME = 'scoop:tenant-refresh';
/** Wait before retrying a refresh whose response never arrived. */
export const REFRESH_RETRY_DELAY_MS = 500;

let inFlight: Promise<string> | null = null;

/**
 * Whether this browser may hold a refresh cookie (the cookie itself is HttpOnly). Only a hint:
 * the server still decides. The split deployment uses it so a visitor who never signed in
 * isn't kept waiting for a sleeping API on the landing page (C7). Never holds a secret.
 */
function createSignedInHint(key: string) {
  const read = (whenUnavailable: boolean) => {
    try {
      return localStorage.getItem(key) === '1';
    } catch {
      return whenUnavailable;
    }
  };
  return {
    remember: (): void => {
      try {
        localStorage.setItem(key, '1');
      } catch {
        // Storage unavailable (private mode, disabled): the hint is optional.
      }
    },
    forget: (): void => {
      try {
        localStorage.removeItem(key);
      } catch {
        // As above.
      }
    },
    /** False only when this browser has certainly never signed in (or signed out since). */
    maybe: () => read(true),
    /** True only when this browser certainly signed in and not out: its session has expired. */
    certain: () => read(false),
  };
}

export const tenantHint = createSignedInHint('scoop:may-be-signed-in');
/** The platform owner's: signing out drops it, so a reload never signs back in by itself. */
export const platformHint = createSignedInHint('scoop:platform-may-be-signed-in');

export const rememberSignedIn = tenantHint.remember;
export const forgetSignedIn = tenantHint.forget;
export const maybeSignedIn = tenantHint.maybe;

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
    rememberSignedIn();
    return token;
  }).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** App start: how many refresh attempts a rate-limited (429) answer may cost, and the longest wait. */
export const STARTUP_REFRESH_ATTEMPTS = 3;
export const STARTUP_MAX_WAIT_MS = 20_000;

/**
 * The refresh at app start. A 429 means "too many requests from here right now", not "signed
 * out": wait as the server asks (capped) and try again, instead of showing the login page to
 * someone whose session is still valid. Other failures reject at once.
 */
export async function refreshAtStartup(
  wait: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await refreshAccessToken();
    } catch (error) {
      const delay = rateLimitDelayMs(error);
      if (delay === null || attempt >= STARTUP_REFRESH_ATTEMPTS) throw error;
      await wait(Math.min(delay, STARTUP_MAX_WAIT_MS));
    }
  }
}

// Adds the bearer token to requests and, on 401 TOKEN_EXPIRED, refreshes once and retries.
// On 401 TOKEN_INVALID (the account was deactivated, or the business is gone) the session is
// over: no refresh, the user is signed out.
// Single flight: `refresh` is expected to share one in-flight request between callers, so N
// requests that expire together trigger exactly one POST /auth/refresh.
import { type AxiosInstance, type InternalAxiosRequestConfig, isAxiosError } from 'axios';
import type { TokenStore } from '../auth/tokenStore';
import { apiErrorCode, rateLimitDelayMs } from './errors';
import { ServerUnavailableError } from './warmup';

interface RetryableConfig extends InternalAxiosRequestConfig {
  _retried?: boolean;
}

export interface RefreshInterceptorOptions {
  tokenStore: TokenStore;
  /** Gets a new access token (and stores it). Rejects when the session can't be refreshed. */
  refresh: () => Promise<string>;
  /**
   * Called when the session is over: refreshing failed, or the API refused the token as
   * invalid (TOKEN_INVALID). The user must log in again. Not called when the refresh was only
   * rate limited (429): the session is still valid, so that request fails with the 429.
   */
  onRefreshFailed: () => void;
}

/** The bearer token a request was sent with, or null. */
function sentToken(config: InternalAxiosRequestConfig): string | null {
  const header: unknown = config.headers.get('Authorization');
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length);
}

export function installRefreshInterceptor(
  instance: AxiosInstance,
  options: RefreshInterceptorOptions,
): void {
  instance.interceptors.request.use((config) => {
    const token = options.tokenStore.get();
    if (token !== null) config.headers.set('Authorization', `Bearer ${token}`);
    return config;
  });

  instance.interceptors.response.use(undefined, async (error: unknown) => {
    if (!isAxiosError(error) || error.config === undefined) throw error;
    const original = error.config as RetryableConfig;
    if (error.response?.status === 401 && apiErrorCode(error.response.data) === 'TOKEN_INVALID') {
      // A refresh can't help (the server deletes the sessions of a deactivated account). Sign
      // out only if this request carried the token we hold now: a late answer to a request of
      // an earlier sign-in must not end a newer one, and with no token there is nothing to end.
      const current = options.tokenStore.get();
      if (current !== null && sentToken(original) === current) {
        options.tokenStore.clear();
        options.onRefreshFailed();
      }
      throw error;
    }
    const expired =
      error.response?.status === 401 && apiErrorCode(error.response.data) === 'TOKEN_EXPIRED';
    if (!expired || original._retried === true) throw error;

    original._retried = true;
    let token: string;
    try {
      token = await options.refresh();
    } catch (refreshError) {
      // Too many refreshes right now: the session is fine, so stay signed in and let this
      // request fail with the 429 (the next one tries again).
      if (rateLimitDelayMs(refreshError) !== null) throw refreshError;
      // The API didn't wake up: no refresh was sent, so the session isn't over either.
      if (refreshError instanceof ServerUnavailableError) throw refreshError;
      options.tokenStore.clear();
      options.onRefreshFailed();
      throw error;
    }
    original.headers.set('Authorization', `Bearer ${token}`);
    return instance(original);
  });
}

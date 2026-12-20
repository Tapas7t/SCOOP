// Adds the bearer token to requests and, on 401 TOKEN_EXPIRED, refreshes once and retries.
// Single flight: `refresh` is expected to share one in-flight request between callers, so N
// requests that expire together trigger exactly one POST /auth/refresh.
import { type AxiosInstance, type InternalAxiosRequestConfig, isAxiosError } from 'axios';
import type { TokenStore } from '../auth/tokenStore';
import { apiErrorCode, rateLimitDelayMs } from './errors';

interface RetryableConfig extends InternalAxiosRequestConfig {
  _retried?: boolean;
}

export interface RefreshInterceptorOptions {
  tokenStore: TokenStore;
  /** Gets a new access token (and stores it). Rejects when the session can't be refreshed. */
  refresh: () => Promise<string>;
  /**
   * Called when refreshing failed: the user must log in again. Not called when the refresh was
   * only rate limited (429): the session is still valid, so that request fails with the 429.
   */
  onRefreshFailed: () => void;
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
      options.tokenStore.clear();
      options.onRefreshFailed();
      throw error;
    }
    original.headers.set('Authorization', `Bearer ${token}`);
    return instance(original);
  });
}

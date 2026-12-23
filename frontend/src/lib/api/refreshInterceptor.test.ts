import axios, { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from 'axios';
import { describe, expect, it, vi } from 'vitest';
import { apiError, fakeAdapter } from '../../test/axiosMock';
import { createTokenStore } from '../auth/tokenStore';
import { installRefreshInterceptor } from './refreshInterceptor';

const EXPIRED = {
  status: 401,
  data: { success: false, error: { code: 'TOKEN_EXPIRED', message: 'x' } },
};
const OK = { status: 200, data: { success: true, data: 'ok' } };

function authHeader(config: InternalAxiosRequestConfig): unknown {
  return config.headers.get('Authorization');
}

/** Server that accepts only `validToken`. */
function setup(validToken = 'new-token') {
  const store = createTokenStore();
  store.set('old-token');
  const seen: unknown[] = [];
  const instance = axios.create({
    adapter: fakeAdapter((config) => {
      seen.push(authHeader(config));
      return authHeader(config) === `Bearer ${validToken}` ? OK : EXPIRED;
    }),
  });
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Single-flight refresh like lib/auth/session.ts: one shared promise.
  let inFlight: Promise<string> | null = null;
  const refreshCalls = vi.fn(async () => {
    await gate;
    store.set(validToken);
    return validToken;
  });
  const refresh = () => {
    inFlight ??= refreshCalls().finally(() => {
      inFlight = null;
    });
    return inFlight;
  };
  const onRefreshFailed = vi.fn();
  installRefreshInterceptor(instance, { tokenStore: store, refresh, onRefreshFailed });
  return { instance, store, seen, refreshCalls, release, onRefreshFailed };
}

describe('refresh-on-401 interceptor', () => {
  it('sends the bearer token from the store', async () => {
    const { instance, seen, release } = setup('old-token');
    release();
    await instance.get('/users/me');
    expect(seen).toEqual(['Bearer old-token']);
  });

  it('on TOKEN_EXPIRED refreshes, then retries the request with the new token', async () => {
    const { instance, seen, refreshCalls, release } = setup();
    release();
    const res = await instance.get('/users/me');
    expect(res.data).toEqual(OK.data);
    expect(refreshCalls).toHaveBeenCalledTimes(1);
    expect(seen).toEqual(['Bearer old-token', 'Bearer new-token']);
  });

  it('refreshes once for many requests that expire together (single flight)', async () => {
    const { instance, refreshCalls, release } = setup();
    const requests = [instance.get('/a'), instance.get('/b'), instance.get('/c')];
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    const results = await Promise.all(requests);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(refreshCalls).toHaveBeenCalledTimes(1);
  });

  it('on TOKEN_INVALID (e.g. a deactivated account): no refresh, signs the user out', async () => {
    const store = createTokenStore();
    store.set('old-token');
    const refresh = vi.fn(() => Promise.resolve('x'));
    const onRefreshFailed = vi.fn();
    const instance = axios.create({
      adapter: fakeAdapter(() => ({
        status: 401,
        data: { success: false, error: { code: 'TOKEN_INVALID', message: 'x' } },
      })),
    });
    installRefreshInterceptor(instance, { tokenStore: store, refresh, onRefreshFailed });
    await expect(instance.get('/users/me')).rejects.toMatchObject({ response: { status: 401 } });
    expect(refresh).not.toHaveBeenCalled();
    expect(onRefreshFailed).toHaveBeenCalledTimes(1);
    expect(store.get()).toBeNull();
  });

  it('a late TOKEN_INVALID for an earlier sign-in leaves the newer session alone', async () => {
    const store = createTokenStore();
    store.set('earlier-token');
    const refresh = vi.fn(() => Promise.resolve('x'));
    const onRefreshFailed = vi.fn();
    const instance = axios.create({
      adapter: fakeAdapter((config) => {
        // While this request was in flight, someone signed in again in this tab.
        expect(authHeader(config)).toBe('Bearer earlier-token');
        store.set('newer-token');
        return {
          status: 401,
          data: { success: false, error: { code: 'TOKEN_INVALID', message: 'x' } },
        };
      }),
    });
    installRefreshInterceptor(instance, { tokenStore: store, refresh, onRefreshFailed });
    await expect(instance.get('/users/me')).rejects.toMatchObject({ response: { status: 401 } });
    expect(onRefreshFailed).not.toHaveBeenCalled();
    expect(store.get()).toBe('newer-token');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('a TOKEN_INVALID with no token held signs nobody out', async () => {
    for (const before of [null, 'gone-token']) {
      const store = createTokenStore();
      if (before !== null) store.set(before);
      const onRefreshFailed = vi.fn();
      const instance = axios.create({
        adapter: fakeAdapter(() => {
          store.clear(); // e.g. signed out while the request was in flight
          return {
            status: 401,
            data: { success: false, error: { code: 'TOKEN_INVALID', message: 'x' } },
          };
        }),
      });
      installRefreshInterceptor(instance, {
        tokenStore: store,
        refresh: vi.fn(() => Promise.resolve('x')),
        onRefreshFailed,
      });
      await expect(instance.get('/users/me')).rejects.toMatchObject({ response: { status: 401 } });
      expect(onRefreshFailed).not.toHaveBeenCalled();
      expect(store.get()).toBeNull();
    }
  });

  it('leaves other errors alone (e.g. 401 UNAUTHORIZED, 403): no refresh, no sign-out', async () => {
    for (const [status, code] of [
      [401, 'UNAUTHORIZED'],
      [403, 'FORBIDDEN'],
    ] as const) {
      const store = createTokenStore();
      store.set('old-token');
      const refresh = vi.fn(() => Promise.resolve('x'));
      const onRefreshFailed = vi.fn();
      const instance = axios.create({
        adapter: fakeAdapter(() => ({
          status,
          data: { success: false, error: { code, message: 'x' } },
        })),
      });
      installRefreshInterceptor(instance, { tokenStore: store, refresh, onRefreshFailed });
      await expect(instance.get('/users/me')).rejects.toMatchObject({ response: { status } });
      expect(refresh).not.toHaveBeenCalled();
      expect(onRefreshFailed).not.toHaveBeenCalled();
      expect(store.get()).toBe('old-token');
    }
  });

  it('when the refresh is refused: clears the token, reports it and rejects', async () => {
    const store = createTokenStore();
    store.set('old-token');
    const onRefreshFailed = vi.fn();
    const instance = axios.create({ adapter: fakeAdapter(() => EXPIRED) });
    installRefreshInterceptor(instance, {
      tokenStore: store,
      refresh: () => Promise.reject(apiError(401, 'REFRESH_TOKEN_INVALID')),
      onRefreshFailed,
    });
    await expect(instance.get('/users/me')).rejects.toMatchObject({ response: { status: 401 } });
    expect(store.get()).toBeNull();
    expect(onRefreshFailed).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['no connection', new AxiosError('Network Error', AxiosError.ERR_NETWORK)],
    ['a server error', apiError(500, 'INTERNAL_ERROR')],
    ['a proxy error', apiError(502, 'BAD_GATEWAY')],
  ])('when the refresh got no usable answer (%s): keeps the session', async (_name, failure) => {
    const store = createTokenStore();
    store.set('old-token');
    const onRefreshFailed = vi.fn();
    const instance = axios.create({ adapter: fakeAdapter(() => EXPIRED) });
    installRefreshInterceptor(instance, {
      tokenStore: store,
      refresh: () => Promise.reject(failure),
      onRefreshFailed,
    });
    await expect(instance.get('/users/me')).rejects.toBe(failure);
    expect(onRefreshFailed).not.toHaveBeenCalled();
    expect(store.get()).toBe('old-token');
  });

  it('when the refresh is only rate limited (429): keeps the session and rejects with the 429', async () => {
    const store = createTokenStore();
    store.set('old-token');
    const onRefreshFailed = vi.fn();
    const limited = new AxiosError(
      'Too Many Requests',
      AxiosError.ERR_BAD_REQUEST,
      undefined,
      null,
      {
        data: { success: false, error: { code: 'RATE_LIMIT_EXCEEDED', message: 'slow down' } },
        status: 429,
        statusText: '429',
        headers: { 'retry-after': '30' },
        config: { headers: new AxiosHeaders() },
      },
    );
    const instance = axios.create({ adapter: fakeAdapter(() => EXPIRED) });
    installRefreshInterceptor(instance, {
      tokenStore: store,
      refresh: () => Promise.reject(limited),
      onRefreshFailed,
    });
    await expect(instance.get('/users/me')).rejects.toMatchObject({ response: { status: 429 } });
    // Not signed out: no "session expired", and the stored token is left alone.
    expect(onRefreshFailed).not.toHaveBeenCalled();
    expect(store.get()).toBe('old-token');
  });

  it('retries only once: a second TOKEN_EXPIRED is not refreshed again', async () => {
    const store = createTokenStore();
    const refresh = vi.fn(() => {
      store.set('still-bad');
      return Promise.resolve('still-bad');
    });
    const handler = vi.fn(() => EXPIRED);
    const instance = axios.create({ adapter: fakeAdapter(handler) });
    installRefreshInterceptor(instance, { tokenStore: store, refresh, onRefreshFailed: vi.fn() });
    await expect(instance.get('/users/me')).rejects.toMatchObject({ response: { status: 401 } });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledTimes(2);
  });
});

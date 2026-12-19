import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { refreshClient } from '../api/refreshClient';
import { REFRESH_LOCK_NAME, refreshAccessToken } from './session';
import { tenantTokenStore } from './tokenStore';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  tenantTokenStore.clear();
});

const ok = (accessToken: string) => ({
  data: { success: true, data: { accessToken, tokenType: 'Bearer', expiresIn: 900 } },
});

const config: InternalAxiosRequestConfig = { headers: new AxiosHeaders() };
/** No response at all: the request may have reached the server and rotated the cookie. */
const networkError = () => new AxiosError('Network Error', AxiosError.ERR_NETWORK, config);
const refusedError = () =>
  new AxiosError('Unauthorized', AxiosError.ERR_BAD_REQUEST, config, null, {
    data: { success: false, error: { code: 'REFRESH_TOKEN_INVALID', message: 'expired' } },
    status: 401,
    statusText: '401',
    headers: {},
    config,
  });

/** A Web Locks stand-in that runs callbacks one at a time, like the browser does across tabs. */
function fakeLocks() {
  let tail: Promise<unknown> = Promise.resolve();
  const names: string[] = [];
  const request = vi.fn((name: string, callback: () => Promise<unknown>) => {
    names.push(name);
    const run = tail.then(callback);
    tail = run.catch(() => undefined);
    return run;
  });
  vi.stubGlobal('navigator', { locks: { request } }); // session.ts reads only navigator.locks
  return { request, names };
}

describe('refreshAccessToken', () => {
  it('shares one POST /auth/refresh between concurrent callers and stores the token', async () => {
    const post = vi.spyOn(refreshClient, 'post').mockResolvedValue({
      data: { success: true, data: { accessToken: 'fresh', tokenType: 'Bearer', expiresIn: 900 } },
    });
    const tokens = await Promise.all([refreshAccessToken(), refreshAccessToken()]);
    expect(tokens).toEqual(['fresh', 'fresh']);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/auth/refresh');
    expect(tenantTokenStore.get()).toBe('fresh');
  });

  it('starts a new request after the previous one settled', async () => {
    const post = vi.spyOn(refreshClient, 'post').mockResolvedValue({
      data: { success: true, data: { accessToken: 'fresh', tokenType: 'Bearer', expiresIn: 900 } },
    });
    await refreshAccessToken();
    await refreshAccessToken();
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('refreshes inside the cross-tab lock, so tabs take turns (A1)', async () => {
    const locks = fakeLocks();
    let inside = 0;
    let most = 0;
    vi.spyOn(refreshClient, 'post').mockImplementation(async () => {
      inside += 1;
      most = Math.max(most, inside);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inside -= 1;
      return ok('fresh');
    });
    // This tab's refresh, and another tab's refresh queued on the same lock.
    const otherTab = locks.request(REFRESH_LOCK_NAME, () => refreshClient.post('/auth/refresh'));
    await Promise.all([refreshAccessToken(), otherTab]);
    expect(locks.names).toEqual([REFRESH_LOCK_NAME, REFRESH_LOCK_NAME]);
    expect(most).toBe(1);
    expect(tenantTokenStore.get()).toBe('fresh');
  });

  it('retries once when the response is lost, then stores the token (A1)', async () => {
    const post = vi
      .spyOn(refreshClient, 'post')
      .mockRejectedValueOnce(networkError())
      .mockResolvedValueOnce(ok('after-retry'));
    await expect(refreshAccessToken()).resolves.toBe('after-retry');
    expect(post).toHaveBeenCalledTimes(2);
    expect(tenantTokenStore.get()).toBe('after-retry');
  });

  it('does not retry a refused refresh, and gives up after one lost retry', async () => {
    const refused = vi.spyOn(refreshClient, 'post').mockRejectedValue(refusedError());
    await expect(refreshAccessToken()).rejects.toThrow('Unauthorized');
    expect(refused).toHaveBeenCalledTimes(1);

    refused.mockReset();
    refused.mockRejectedValue(networkError());
    await expect(refreshAccessToken()).rejects.toThrow('Network Error');
    expect(refused).toHaveBeenCalledTimes(2);
    expect(tenantTokenStore.get()).toBeNull();
  });
});

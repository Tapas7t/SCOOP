import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeAdapter } from '../../test/axiosMock';
import { platformSessionExpired } from '../auth/events';
import { platformTokenStore, tenantTokenStore } from '../auth/tokenStore';
import { PLATFORM_LOGIN_PATH, platformClient } from './platformClient';

const UNAUTHORIZED = {
  status: 401,
  data: { success: false, error: { code: 'TOKEN_EXPIRED', message: 'x' } },
};

afterEach(() => {
  platformTokenStore.clear();
  tenantTokenStore.clear();
});

describe('platformClient', () => {
  it('uses the platform token, never the tenant one', async () => {
    platformTokenStore.set('platform-token');
    tenantTokenStore.set('tenant-token');
    let header: unknown;
    await platformClient.get('/platform/tenants', {
      adapter: fakeAdapter((config) => {
        header = config.headers.get('Authorization');
        return { status: 200, data: { success: true, data: [] } };
      }),
    });
    expect(header).toBe('Bearer platform-token');
  });

  it('on 401 clears the platform session and signals it (no refresh)', async () => {
    platformTokenStore.set('platform-token');
    const listener = vi.fn();
    const unsubscribe = platformSessionExpired.subscribe(listener);
    await expect(
      platformClient.get('/platform/tenants', { adapter: fakeAdapter(() => UNAUTHORIZED) }),
    ).rejects.toMatchObject({ response: { status: 401 } });
    unsubscribe();
    expect(platformTokenStore.get()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('a late 401 for an earlier token leaves the current session alone', async () => {
    platformTokenStore.set('old-token');
    const listener = vi.fn();
    const unsubscribe = platformSessionExpired.subscribe(listener);
    await expect(
      platformClient.get('/platform/tenants', {
        adapter: fakeAdapter(() => {
          platformTokenStore.set('new-token'); // signed in again meanwhile
          return UNAUTHORIZED;
        }),
      }),
    ).rejects.toMatchObject({ response: { status: 401 } });
    unsubscribe();
    expect(platformTokenStore.get()).toBe('new-token');
    expect(listener).not.toHaveBeenCalled();
  });

  it('a failed login is a form error, not an expired session', async () => {
    const listener = vi.fn();
    const unsubscribe = platformSessionExpired.subscribe(listener);
    await expect(
      platformClient.post(PLATFORM_LOGIN_PATH, {}, { adapter: fakeAdapter(() => UNAUTHORIZED) }),
    ).rejects.toBeTruthy();
    unsubscribe();
    expect(listener).not.toHaveBeenCalled();
  });
});

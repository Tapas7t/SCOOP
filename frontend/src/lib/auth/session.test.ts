import { afterEach, describe, expect, it, vi } from 'vitest';
import { refreshClient } from '../api/refreshClient';
import { refreshAccessToken } from './session';
import { tenantTokenStore } from './tokenStore';

afterEach(() => {
  vi.restoreAllMocks();
  tenantTokenStore.clear();
});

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
});

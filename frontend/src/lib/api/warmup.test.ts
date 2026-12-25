// Zero-cost deployment C7: the cold-start gate. No request (above all no refresh) leaves until
// the API answers GET /ready with its JSON; a host's HTML waking page never counts as ready.
import axios from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeAdapter } from '../../test/axiosMock';
import { tenantTokenStore } from '../auth/tokenStore';
import { refreshAccessToken } from '../auth/session';
import { refreshClient } from './refreshClient';
import { installRefreshInterceptor } from './refreshInterceptor';
import {
  configureWarmupForTests,
  ensureServerAwake,
  getWarmupState,
  installWarmupGate,
  noteApiResponse,
  probeReady,
  ServerUnavailableError,
  subscribeWarmup,
  type WarmupState,
} from './warmup';

const READY_URL = 'https://scoop-api.onrender.com/ready';
const fast = { intervalMs: 1, attemptTimeoutMs: 50, maxWaitMs: 200, noticeDelayMs: 0 };

/** A probe that answers from a list (true = ready), then keeps answering the last value. */
function scriptedProbe(...answers: boolean[]) {
  return vi.fn<(url: string, signal: AbortSignal) => Promise<boolean>>(() =>
    Promise.resolve(answers.length > 1 ? (answers.shift() ?? false) : (answers[0] ?? false)),
  );
}

const originalAdapter = refreshClient.defaults.adapter;
afterEach(() => {
  configureWarmupForTests({ readyUrl: null });
  refreshClient.defaults.adapter = originalAdapter;
  tenantTokenStore.clear();
  vi.unstubAllGlobals();
});

describe('ensureServerAwake', () => {
  it('without a gate (local development, single-host deployments) it waits for nothing', async () => {
    const probe = scriptedProbe(false);
    configureWarmupForTests({ readyUrl: null, probe });
    await ensureServerAwake();
    expect(probe).not.toHaveBeenCalled();
  });

  it('waits for /ready, showing the notice meanwhile, then lets requests go', async () => {
    const probe = scriptedProbe(false, false, true);
    configureWarmupForTests({ readyUrl: READY_URL, probe, ...fast });
    const seen: WarmupState[] = [];
    const unsubscribe = subscribeWarmup((s) => seen.push(s));
    await ensureServerAwake();
    unsubscribe();
    expect(probe).toHaveBeenCalledTimes(3);
    expect(probe.mock.calls[0]?.[0]).toBe(READY_URL);
    expect(seen).toEqual(['waiting', 'idle']);
    expect(getWarmupState()).toBe('idle');
  });

  it('shares one probe loop between everyone waiting', async () => {
    const probe = scriptedProbe(false, true);
    configureWarmupForTests({ readyUrl: READY_URL, probe, ...fast });
    await Promise.all([ensureServerAwake(), ensureServerAwake(), ensureServerAwake()]);
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('skips the probe while the API has answered recently, and probes again after idling', async () => {
    const probe = scriptedProbe(true);
    configureWarmupForTests({ readyUrl: READY_URL, probe, ...fast, idleMs: 1_000 });
    noteApiResponse();
    await ensureServerAwake();
    expect(probe).not.toHaveBeenCalled();

    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 2_000);
      await ensureServerAwake();
      expect(probe).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up after the waiting period with ServerUnavailableError and offers a retry', async () => {
    const probe = scriptedProbe(false);
    configureWarmupForTests({ readyUrl: READY_URL, probe, ...fast, maxWaitMs: 20 });
    await expect(ensureServerAwake()).rejects.toBeInstanceOf(ServerUnavailableError);
    expect(getWarmupState()).toBe('failed');
  });

  it('aborts a probe that hangs at its own deadline and tries again', async () => {
    let calls = 0;
    const probe = vi.fn((_url: string, signal: AbortSignal) => {
      calls += 1;
      if (calls > 1) return Promise.resolve(true);
      return new Promise<boolean>((resolve) => {
        signal.addEventListener('abort', () => {
          resolve(false);
        });
      });
    });
    configureWarmupForTests({ readyUrl: READY_URL, probe, ...fast, attemptTimeoutMs: 10 });
    await ensureServerAwake();
    expect(calls).toBe(2);
  });
});

describe('probeReady: only the API’s own JSON counts', () => {
  function answer(body: string, init: ResponseInit) {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(body, init))),
    );
  }
  const signal = new AbortController().signal;

  it('accepts 200 JSON { success: true, data: { status: "ready" } }', async () => {
    answer(JSON.stringify({ success: true, data: { status: 'ready' } }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
    expect(await probeReady(READY_URL, signal)).toBe(true);
  });

  it('refuses a host’s HTML loading page, even with status 200', async () => {
    answer('<html><body>Service waking up…</body></html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });
    expect(await probeReady(READY_URL, signal)).toBe(false);
  });

  it('refuses 503 (database not ready), other JSON, and network errors', async () => {
    answer(JSON.stringify({ success: false }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    });
    expect(await probeReady(READY_URL, signal)).toBe(false);
    answer(JSON.stringify({ success: true, data: { status: 'ok' } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
    expect(await probeReady(READY_URL, signal)).toBe(false);
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    expect(await probeReady(READY_URL, signal)).toBe(false);
  });

  it('sends no cookie and accepts no cached answer', async () => {
    const fetchSpy = vi.fn(() =>
      Promise.resolve(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
      ),
    );
    vi.stubGlobal('fetch', fetchSpy);
    await probeReady(READY_URL, signal);
    expect(fetchSpy).toHaveBeenCalledWith(
      READY_URL,
      expect.objectContaining({ credentials: 'omit', cache: 'no-store' }),
    );
  });
});

describe('the refresh is never sent to an API that is still waking up', () => {
  it('holds POST /auth/refresh until /ready answered', async () => {
    let release: (ready: boolean) => void = () => undefined;
    const events: string[] = [];
    const probe = vi.fn(() => {
      events.push('probe');
      return new Promise<boolean>((resolve) => {
        release = resolve;
      });
    });
    configureWarmupForTests({ readyUrl: READY_URL, probe, ...fast, attemptTimeoutMs: 5_000 });
    refreshClient.defaults.adapter = fakeAdapter(() => {
      events.push('refresh');
      return { status: 200, data: { success: true, data: { accessToken: 'fresh-token' } } };
    });

    const refreshing = refreshAccessToken();
    await vi.waitFor(() => {
      expect(probe).toHaveBeenCalled();
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(events).toEqual(['probe']); // still waiting: nothing sent

    release(true);
    expect(await refreshing).toBe('fresh-token');
    expect(events).toEqual(['probe', 'refresh']);
  });

  it('sends no refresh at all when the API never wakes', async () => {
    configureWarmupForTests({ readyUrl: READY_URL, probe: scriptedProbe(false), ...fast });
    const adapter = vi.fn(fakeAdapter(() => ({ status: 200, data: {} })));
    refreshClient.defaults.adapter = adapter;
    await expect(refreshAccessToken()).rejects.toBeInstanceOf(ServerUnavailableError);
    expect(adapter).not.toHaveBeenCalled();
  });

  it('a failed wake-up mid-session does not sign the user out', async () => {
    const instance = axios.create();
    installWarmupGate(instance);
    tenantTokenStore.set('expired-token');
    const onRefreshFailed = vi.fn();
    installRefreshInterceptor(instance, {
      tokenStore: tenantTokenStore,
      refresh: () => Promise.reject(new ServerUnavailableError()),
      onRefreshFailed,
    });
    instance.defaults.adapter = fakeAdapter(() => ({
      status: 401,
      data: { success: false, error: { code: 'TOKEN_EXPIRED', message: 'expired' } },
    }));
    await expect(instance.get('/leads')).rejects.toBeInstanceOf(ServerUnavailableError);
    expect(onRefreshFailed).not.toHaveBeenCalled();
    expect(tenantTokenStore.get()).toBe('expired-token');
  });
});

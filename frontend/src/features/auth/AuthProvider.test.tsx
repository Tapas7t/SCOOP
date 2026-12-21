// Zero-cost deployment C7: restoring the session around a sleeping API. A visitor who never
// signed in sees the public pages at once; a returning user waits for the API instead of
// having a refresh time out; if the API never wakes, nothing is sent and nothing is lost.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ServerWarmupNotice } from '../../components/ServerWarmupNotice';
import { client } from '../../lib/api/client';
import { refreshClient } from '../../lib/api/refreshClient';
import { configureWarmupForTests } from '../../lib/api/warmup';
import { maybeSignedIn, rememberSignedIn } from '../../lib/auth/session';
import { tenantTokenStore } from '../../lib/auth/tokenStore';
import { fakeAdapter } from '../../test/axiosMock';
import { makeUser } from '../../test/renderWithAuth';
import { AuthProvider } from './AuthProvider';
import { useAuth } from './authContext';

const READY_URL = 'https://scoop-api.onrender.com/ready';
const fast = { intervalMs: 1, attemptTimeoutMs: 50, noticeDelayMs: 0 };

function Status() {
  const { state } = useAuth();
  return <p>status: {state.status}</p>;
}

function renderProvider() {
  const queryClient = new QueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <ServerWarmupNotice />
      <AuthProvider>
        <Status />
      </AuthProvider>
    </QueryClientProvider>,
  );
}

const originalRefreshAdapter = refreshClient.defaults.adapter;
const originalClientAdapter = client.defaults.adapter;
let refreshCalls: number;

beforeEach(() => {
  localStorage.clear();
  refreshCalls = 0;
  refreshClient.defaults.adapter = fakeAdapter(() => {
    refreshCalls += 1;
    return { status: 200, data: { success: true, data: { accessToken: 'restored-token' } } };
  });
  client.defaults.adapter = fakeAdapter(() => ({
    status: 200,
    data: { success: true, data: makeUser('agent') },
  }));
});

afterEach(() => {
  configureWarmupForTests({ readyUrl: null });
  refreshClient.defaults.adapter = originalRefreshAdapter;
  client.defaults.adapter = originalClientAdapter;
  tenantTokenStore.clear();
  localStorage.clear();
});

describe('session restore with the cold-start gate', () => {
  it('a visitor who never signed in here gets the public pages at once: no probe, no refresh', () => {
    const probe = vi.fn(() => Promise.resolve(true));
    configureWarmupForTests({ readyUrl: READY_URL, probe, ...fast });
    renderProvider();
    expect(screen.getByText('status: anonymous')).toBeInTheDocument();
    expect(probe).not.toHaveBeenCalled();
    expect(refreshCalls).toBe(0);
  });

  it('a returning user waits for the API, then the refresh restores the session', async () => {
    rememberSignedIn();
    const probe = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    configureWarmupForTests({ readyUrl: READY_URL, probe, ...fast, maxWaitMs: 5_000 });
    renderProvider();
    expect(screen.getByText('status: loading')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('status: authenticated')).toBeInTheDocument();
    });
    expect(probe).toHaveBeenCalledTimes(2);
    expect(refreshCalls).toBe(1);
  });

  it('when the API never wakes: no refresh is sent, the hint is kept, a retry is offered', async () => {
    rememberSignedIn();
    configureWarmupForTests({
      readyUrl: READY_URL,
      probe: () => Promise.resolve(false),
      ...fast,
      maxWaitMs: 20,
    });
    renderProvider();
    expect(await screen.findByRole('alert')).toHaveTextContent('The demo server didn’t start.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByText('status: loading')).toBeInTheDocument();
    expect(refreshCalls).toBe(0);
    expect(maybeSignedIn()).toBe(true);
  });

  it('a refused refresh (signed out elsewhere) forgets the hint', async () => {
    rememberSignedIn();
    configureWarmupForTests({ readyUrl: READY_URL, probe: () => Promise.resolve(true), ...fast });
    refreshClient.defaults.adapter = fakeAdapter(() => ({
      status: 401,
      data: { success: false, error: { code: 'REFRESH_TOKEN_INVALID', message: 'gone' } },
    }));
    renderProvider();
    await waitFor(() => {
      expect(screen.getByText('status: anonymous')).toBeInTheDocument();
    });
    expect(maybeSignedIn()).toBe(false);
  });
});

describe('without the gate (local development, single-host deployments)', () => {
  it('restores the session as before, whatever the hint says', async () => {
    configureWarmupForTests({ readyUrl: null });
    renderProvider();
    await waitFor(() => {
      expect(screen.getByText('status: authenticated')).toBeInTheDocument();
    });
    expect(refreshCalls).toBe(1);
  });
});

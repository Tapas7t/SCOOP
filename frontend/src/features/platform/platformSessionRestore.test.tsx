// A page load at a platform owner address, with the real provider, guard and login page.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError } from 'axios';
import { StrictMode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { platformClient } from '../../lib/api/platformClient';
import { platformHint } from '../../lib/auth/session';
import { platformTokenStore } from '../../lib/auth/tokenStore';
import { fakeAdapter, type FakeReply } from '../../test/axiosMock';
import { PlatformLoginPage } from './pages/PlatformLoginPage';
import { usePlatformAuth } from './platformAuthContext';
import { PlatformAuthProvider } from './PlatformAuthProvider';
import { RequirePlatformAuth } from './RequirePlatformAuth';

const original = platformClient.defaults.adapter;
const OK: FakeReply = {
  status: 200,
  data: { success: true, data: { accessToken: 'restored', admin: { id: 'a', name: 'Owner' } } },
};
const failure = (status: number, code: string): FakeReply => ({
  status,
  data: { success: false, error: { code, message: code } },
});

let calls: string[];
let shown: string[];
beforeEach(() => {
  localStorage.clear();
  calls = [];
  shown = [];
});
afterEach(() => {
  platformClient.defaults.adapter = original;
  platformTokenStore.clear();
  localStorage.clear();
});

function Trail() {
  shown.push(useLocation().pathname);
  return null;
}
function Dashboard() {
  const { admin, logout } = usePlatformAuth();
  return (
    <>
      <p>dashboard of {admin?.name}</p>
      <button onClick={logout}>out</button>
    </>
  );
}

function load(answer: (url: string) => FakeReply | Promise<FakeReply>) {
  platformClient.defaults.adapter = fakeAdapter((config) => {
    calls.push(config.url ?? '');
    return answer(config.url ?? '');
  });
  return render(
    <StrictMode>
      <QueryClientProvider client={new QueryClient()}>
        <PlatformAuthProvider>
          <MemoryRouter initialEntries={['/platform/tenants']}>
            <Trail />
            <Routes>
              <Route path="/platform/login" element={<PlatformLoginPage />} />
              <Route element={<RequirePlatformAuth />}>
                <Route path="/platform/*" element={<Dashboard />} />
              </Route>
            </Routes>
          </MemoryRouter>
        </PlatformAuthProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}

describe('reloading as the platform owner', () => {
  it('stays on the same page: loading, then the dashboard, never the login page', async () => {
    platformHint.remember();
    let answer: (reply: FakeReply) => void = () => undefined;
    load(() => new Promise((resolve) => (answer = resolve)));
    expect(screen.getByRole('status')).toHaveTextContent('Loading your session');
    expect(screen.queryByText(/dashboard/)).toBeNull();
    await waitFor(() => {
      expect(calls).toEqual(['/platform/auth/session']); // once, StrictMode or not
    });
    answer(OK);
    await screen.findByText('dashboard of Owner');
    expect(platformTokenStore.get()).toBe('restored');
    expect(new Set(shown)).toEqual(new Set(['/platform/tenants']));
  });

  it.each(['UNAUTHORIZED', 'TOKEN_EXPIRED', 'TOKEN_INVALID'])(
    'a session that is over (%s) goes to the login page once and says why',
    async (code) => {
      platformHint.remember();
      load(() => failure(401, code));
      expect(await screen.findByText(/Session expired/)).toBeInTheDocument();
      expect(screen.getByLabelText('Password')).toBeInTheDocument();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(calls).toHaveLength(1);
      expect([...new Set(shown)]).toEqual(['/platform/tenants', '/platform/login']);
      expect(platformHint.maybe()).toBe(false);
    },
  );

  it.each([
    [
      'no connection',
      () => {
        throw new AxiosError('Network Error', AxiosError.ERR_NETWORK);
      },
    ],
    ['a server error', () => failure(500, 'INTERNAL_ERROR')],
    ['too many requests', () => failure(429, 'RATE_LIMIT_EXCEEDED')],
  ])('%s is not a logout: offers a retry and keeps the session', async (_name, answer) => {
    platformHint.remember();
    load(answer);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText(/dashboard/)).toBeNull();
    expect(new Set(shown)).toEqual(new Set(['/platform/tenants']));
    expect(platformHint.maybe()).toBe(true);
  });

  it('after signing out, a reload does not sign back in, even if the server missed it', async () => {
    platformHint.remember();
    const page = load((url) => {
      if (url === '/platform/auth/logout') return failure(500, 'INTERNAL_ERROR');
      return OK;
    });
    await userEvent.setup().click(await screen.findByText('out'));
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    page.unmount();
    calls = [];
    load(() => OK);
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it('a 401 while working ends the session, without another restore', async () => {
    platformHint.remember();
    load((url) => (url === '/platform/auth/session' ? OK : failure(401, 'TOKEN_INVALID')));
    await screen.findByText('dashboard of Owner');
    await act(async () => {
      await platformClient.get('/platform/tenants').catch(() => undefined);
    });
    expect(await screen.findByText(/Session expired/)).toBeInTheDocument();
    expect(calls).toEqual(['/platform/auth/session', '/platform/tenants']);
  });

  it('visitors who never signed in here cause no request', () => {
    load(() => OK);
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(calls).toEqual([]);
  });
});

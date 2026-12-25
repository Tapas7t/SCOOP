// A page load at a protected address, with the real provider, guards and login page: business
// admin and agent. The API is faked; nothing else is.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { AxiosError } from 'axios';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { client } from '../../lib/api/client';
import { refreshClient } from '../../lib/api/refreshClient';
import { configureWarmupForTests } from '../../lib/api/warmup';
import { maybeSignedIn, rememberSignedIn } from '../../lib/auth/session';
import { tenantTokenStore } from '../../lib/auth/tokenStore';
import { fakeAdapter, type FakeReply } from '../../test/axiosMock';
import { makeUser } from '../../test/renderWithAuth';
import { AuthProvider } from './AuthProvider';
import { RequireAuth, RequireRole } from './guards';
import { LoginPage } from './pages/LoginPage';
import type { UserRole } from './types';

const originals = [refreshClient.defaults.adapter, client.defaults.adapter] as const;
const OK: FakeReply = { status: 200, data: { success: true, data: { accessToken: 'restored' } } };
const failure = (status: number, code: string): FakeReply => ({
  status,
  data: { success: false, error: { code, message: code } },
});
const offline = (): never => {
  throw new AxiosError('Network Error', AxiosError.ERR_NETWORK);
};

let refreshCalls: number;
let shown: string[];

beforeEach(() => {
  localStorage.clear();
  configureWarmupForTests({ readyUrl: null });
  refreshCalls = 0;
  shown = [];
});
afterEach(() => {
  [refreshClient.defaults.adapter, client.defaults.adapter] = originals;
  tenantTokenStore.clear();
  localStorage.clear();
});

function Trail() {
  shown.push(useLocation().pathname);
  return null;
}

function load(
  path: string,
  role: UserRole,
  answerRefresh: () => FakeReply | Promise<FakeReply>,
  answerMe: () => FakeReply = () => ({
    status: 200,
    data: { success: true, data: makeUser(role) },
  }),
) {
  refreshClient.defaults.adapter = fakeAdapter(() => {
    refreshCalls += 1;
    return answerRefresh();
  });
  client.defaults.adapter = fakeAdapter(answerMe);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider>
        <MemoryRouter initialEntries={[path]}>
          <Trail />
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route element={<RequireAuth />}>
              <Route element={<RequireRole roles={['admin']} />}>
                <Route path="/admin/*" element={<p>admin page</p>} />
              </Route>
              <Route element={<RequireRole roles={['agent']} />}>
                <Route path="/agent/*" element={<p>agent page</p>} />
              </Route>
            </Route>
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>,
  );
}

describe.each(['admin', 'agent'] as const)('reloading as %s', (role) => {
  const nested = `/${role}/leads/42`;

  it('stays on the same nested page, and never passes through the login page', async () => {
    rememberSignedIn();
    load(nested, role, () => OK);
    expect(screen.getByRole('status')).toHaveTextContent('Loading your session');
    await screen.findByText(`${role} page`);
    expect(new Set(shown)).toEqual(new Set([nested]));
    expect(refreshCalls).toBe(1);
  });

  it('a slow check shows the loading screen: neither the page nor the login form', async () => {
    rememberSignedIn();
    let answer: (reply: FakeReply) => void = () => undefined;
    load(nested, role, () => new Promise((resolve) => (answer = resolve)));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole('status')).toHaveTextContent('Loading your session');
    expect(screen.queryByText(`${role} page`)).toBeNull();
    expect(screen.queryByLabelText('Password')).toBeNull();
    answer(OK);
    await screen.findByText(`${role} page`);
  });

  it('an expired session goes to the login page once, says why, and does not loop', async () => {
    rememberSignedIn();
    load(nested, role, () => failure(401, 'REFRESH_TOKEN_INVALID'));
    expect(await screen.findByText(/Your session has expired/)).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(refreshCalls).toBe(1);
    expect([...new Set(shown)]).toEqual([nested, '/login']);
    expect(maybeSignedIn()).toBe(false);
  });

  it.each([
    ['no connection', offline],
    ['a server error', () => failure(500, 'INTERNAL_ERROR')],
    ['a proxy timeout', () => failure(504, 'GATEWAY_TIMEOUT')],
    ['the origin lock', () => failure(403, 'FORBIDDEN')],
    ['a missing route during a deploy', () => failure(404, 'NOT_FOUND')],
    ["the host's own 401 page", () => ({ status: 401, data: '<html>' })],
  ])('%s is not a logout: offers a retry and keeps the session', async (_name, answer) => {
    rememberSignedIn();
    load(nested, role, answer);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText(`${role} page`)).toBeNull();
    expect(new Set(shown)).toEqual(new Set([nested]));
    expect(maybeSignedIn()).toBe(true);
  });

  it('the same when only the user could not be loaded', async () => {
    rememberSignedIn();
    load(nested, role, () => OK, offline);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(maybeSignedIn()).toBe(true);
  });
});

describe('who may see what', () => {
  it('a suspended business is told so on the login page', async () => {
    rememberSignedIn();
    load('/admin', 'admin', () => failure(403, 'TENANT_SUSPENDED'));
    expect(await screen.findByText(/suspended/)).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(maybeSignedIn()).toBe(false);
  });

  it.each([
    ['admin', '/agent/leads', '/admin'],
    ['agent', '/admin/team', '/agent'],
  ] as const)('a reloaded %s at %s goes to %s', async (role, path, home) => {
    load(path, role, () => OK);
    await screen.findByText(`${role} page`);
    expect(shown.at(-1)).toBe(home);
    expect(shown).not.toContain('/login');
  });

  it('someone who never signed in gets the login page without an "expired" message', async () => {
    load('/admin', 'admin', () => failure(401, 'REFRESH_TOKEN_INVALID'));
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(screen.queryByText(/expired/)).toBeNull();
  });
});

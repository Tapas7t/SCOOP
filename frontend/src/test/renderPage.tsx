// Renders a page with auth, a fresh QueryClient and a router, and answers the shared axios
// client's requests from `handler`. Every request is recorded in `calls`.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { InternalAxiosRequestConfig } from 'axios';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { AuthContext } from '../features/auth/authContext';
import type { TenantSummary, UserRole } from '../features/auth/types';
import { client } from '../lib/api/client';
import { type FakeReply, fakeAdapter } from './axiosMock';
import { authValue, makeUser } from './renderWithAuth';

export interface RecordedCall {
  method: string;
  url: string;
  params: Record<string, unknown>;
  body: unknown;
}

export function ok(data: unknown, extra: Record<string, unknown> = {}): FakeReply {
  return { status: 200, data: { success: true, data, ...extra } };
}

export function renderPage({
  ui,
  path,
  url,
  role = 'admin',
  handler,
  tenant,
}: {
  ui: ReactNode;
  path: string;
  url: string;
  role?: UserRole;
  handler: (call: RecordedCall) => FakeReply;
  /** Overrides for the signed-in user's business (e.g. dealValue). */
  tenant?: Partial<TenantSummary>;
}) {
  const calls: RecordedCall[] = [];
  client.defaults.adapter = fakeAdapter((config: InternalAxiosRequestConfig) => {
    const call: RecordedCall = {
      method: (config.method ?? 'get').toUpperCase(),
      url: config.url ?? '',
      params: (config.params ?? {}) as Record<string, unknown>,
      body: typeof config.data === 'string' ? (JSON.parse(config.data) as unknown) : undefined,
    };
    calls.push(call);
    return handler(call);
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const base = makeUser(role);
  const auth = authValue({
    status: 'authenticated',
    user: { ...base, tenant: { ...base.tenant, ...tenant } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={auth}>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path={path} element={ui} />
            <Route path="*" element={<p>Elsewhere</p>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  return { calls, auth, user: userEvent.setup() };
}

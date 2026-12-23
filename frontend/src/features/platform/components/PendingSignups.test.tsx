import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { InternalAxiosRequestConfig } from 'axios';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { platformClient } from '../../../lib/api/platformClient';
import { type FakeReply, fakeAdapter } from '../../../test/axiosMock';
import type { TenantListItem } from '../types';
import { PendingSignups } from './PendingSignups';
import { SignupModeCard } from './SignupModeCard';

interface Call {
  method: string;
  url: string;
  params: Record<string, unknown>;
  body: unknown;
}

function tenant(overrides: Partial<TenantListItem>): TenantListItem {
  return {
    id: 't1',
    name: 'Bright Future Academy',
    slug: 'bright-future-academy',
    status: 'pending',
    timezone: 'Asia/Kolkata',
    country: 'IN',
    currency: 'INR',
    industry: 'education',
    usage: { agents: 0, leads: 0, lastActiveAt: null },
    createdAt: '2026-12-18T08:00:00.000Z',
    userCounts: { total: 1, admins: 1, agents: 0, active: 1, invited: 0, deactivated: 0 },
    admins: [],
    signup: {
      emailVerified: true,
      decidedAt: null,
      rejectionReason: null,
      owner: { name: 'Priya Sharma', email: 'priya@brightfuture.example', phone: '+919810012345' },
    },
    ...overrides,
  };
}

const ok = (data: unknown, extra: Record<string, unknown> = {}): FakeReply => ({
  status: 200,
  data: { success: true, data, ...extra },
});

const originalAdapter = platformClient.defaults.adapter;
afterEach(() => {
  platformClient.defaults.adapter = originalAdapter;
});

function setup(ui: ReactNode, handler: (call: Call) => FakeReply) {
  const calls: Call[] = [];
  platformClient.defaults.adapter = fakeAdapter((config: InternalAxiosRequestConfig) => {
    const call = {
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
  render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
  return { calls, user: userEvent.setup() };
}

const pendingList = (rows: TenantListItem[]) =>
  ok(rows, { pagination: { total: rows.length, page: 1, limit: 100, totalPages: 1 } });

describe('PendingSignups (AUTH-10)', () => {
  it('lists signups with the owner and approves one', async () => {
    const { calls, user } = setup(<PendingSignups />, (call) =>
      call.method === 'POST'
        ? ok({ tenant: tenant({ status: 'active' }), emailSent: true })
        : pendingList([tenant({})]),
    );
    expect(await screen.findByText('Bright Future Academy')).toBeInTheDocument();
    expect(screen.getByText('Priya Sharma')).toBeInTheDocument();
    expect(screen.getByText('Education')).toBeInTheDocument();
    expect(screen.getByText('Email confirmed')).toBeInTheDocument();
    expect(calls[0]?.params).toMatchObject({ status: 'pending' });

    await user.click(screen.getByRole('button', { name: 'Approve Bright Future Academy' }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'POST')?.url).toBe('/platform/tenants/t1/approve');
    });
    expect(await screen.findByText(/is approved\. The owner has been emailed/)).toBeInTheDocument();
  });

  it("can't approve before the owner confirms their email", async () => {
    setup(<PendingSignups />, () =>
      pendingList([
        tenant({
          signup: {
            emailVerified: false,
            decidedAt: null,
            rejectionReason: null,
            owner: { name: 'Priya Sharma', email: 'priya@brightfuture.example', phone: null },
          },
        }),
      ]),
    );
    expect(
      await screen.findByRole('button', { name: 'Approve Bright Future Academy' }),
    ).toBeDisabled();
    expect(screen.getByText('Email not confirmed')).toBeInTheDocument();
  });

  it('rejects with an optional reason', async () => {
    const { calls, user } = setup(<PendingSignups />, (call) =>
      call.method === 'POST'
        ? ok({ tenant: tenant({ status: 'rejected' }), emailSent: true })
        : pendingList([tenant({})]),
    );
    await user.click(await screen.findByRole('button', { name: 'Reject Bright Future Academy' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Reject Bright Future Academy?',
    });
    await user.type(within(dialog).getByLabelText('Reason (optional)'), 'Could not verify');
    await user.click(within(dialog).getByRole('button', { name: 'Reject business' }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'POST')).toMatchObject({
        url: '/platform/tenants/t1/reject',
        body: { reason: 'Could not verify' },
      });
    });
  });

  it('shows nothing when no one is waiting', async () => {
    const { calls } = setup(<PendingSignups />, () => pendingList([]));
    await waitFor(() => {
      expect(calls).toHaveLength(1);
    });
    expect(screen.queryByText('Waiting for approval')).not.toBeInTheDocument();
  });
});

describe('SignupModeCard', () => {
  it('shows and changes the signup mode', async () => {
    const { calls, user } = setup(<SignupModeCard />, (call) =>
      call.method === 'PATCH' ? ok({ signupMode: 'closed' }) : ok({ signupMode: 'approval' }),
    );
    await waitFor(() => {
      expect(screen.getByRole('radio', { name: /Approval needed/ })).toBeChecked();
    });
    await user.click(screen.getByRole('radio', { name: /Closed/ }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ signupMode: 'closed' });
    });
    await waitFor(() => {
      expect(screen.getByRole('radio', { name: /Closed/ })).toBeChecked();
    });
  });
});

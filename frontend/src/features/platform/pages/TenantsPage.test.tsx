import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { InternalAxiosRequestConfig } from 'axios';
import { afterEach, describe, expect, it } from 'vitest';
import { platformClient } from '../../../lib/api/platformClient';
import { type FakeReply, fakeAdapter } from '../../../test/axiosMock';
import type { TenantListItem } from '../types';
import { TenantsPage } from './TenantsPage';

interface Call {
  method: string;
  url: string;
  params: Record<string, unknown>;
  body: unknown;
}

const originalAdapter = platformClient.defaults.adapter;
afterEach(() => {
  platformClient.defaults.adapter = originalAdapter;
});

function makeTenant(overrides: Partial<TenantListItem> = {}): TenantListItem {
  return {
    id: 't1',
    name: 'Acme Realty',
    slug: 'acme-realty',
    status: 'active',
    timezone: 'Asia/Kolkata',
    country: 'IN',
    currency: 'INR',
    industry: 'real_estate',
    usage: { agents: 3, leads: 56, lastActiveAt: '2026-12-19T10:00:00.000Z' },
    createdAt: '2026-12-01T08:00:00.000Z',
    userCounts: { total: 4, admins: 1, agents: 3, active: 4, invited: 0, deactivated: 0 },
    admins: [],
    signup: null,
    ...overrides,
  };
}

const ok = (data: unknown, extra: Record<string, unknown> = {}): FakeReply => ({
  status: 200,
  data: { success: true, data, ...extra },
});

function setup(handler: (call: Call) => FakeReply) {
  const calls: Call[] = [];
  platformClient.defaults.adapter = fakeAdapter((config: InternalAxiosRequestConfig) => {
    const call: Call = {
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
  render(
    <QueryClientProvider client={queryClient}>
      <TenantsPage />
    </QueryClientProvider>,
  );
  return { calls, user: userEvent.setup() };
}

describe('TenantsPage (Platform Owner Dashboard)', () => {
  it('renders overview metrics, status filtering, search, and business detail drawer', async () => {
    const acme = makeTenant({ id: 't1', name: 'Acme Realty', status: 'active' });
    const urban = makeTenant({
      id: 't2',
      name: 'Urban Homes',
      slug: 'urban-homes',
      status: 'suspended',
      timezone: 'Europe/London',
    });

    const { calls, user } = setup((call) => {
      if (call.url === '/platform/settings') return ok({ signupMode: 'approval' });
      if (call.url === '/platform/tenants' && call.method === 'GET') {
        const status = call.params.status;
        if (call.params.search === 'Urban') {
          return ok([urban], { pagination: { total: 1, page: 1, limit: 20, totalPages: 1 } });
        }
        if (call.params.limit === 1) {
          const total = status === 'active' ? 12 : status === 'suspended' ? 2 : 15;
          return ok([acme], { pagination: { total, page: 1, limit: 1, totalPages: total } });
        }
        if (status === 'pending') {
          return ok([], { pagination: { total: 1, page: 1, limit: 100, totalPages: 1 } });
        }
        if (status === 'suspended') {
          return ok([urban], { pagination: { total: 2, page: 1, limit: 20, totalPages: 1 } });
        }
        return ok([acme, urban], { pagination: { total: 15, page: 1, limit: 20, totalPages: 1 } });
      }
      if (call.method === 'GET' && call.url === '/platform/tenants/t1') return ok(acme);
      if (call.method === 'PATCH' && call.url === '/platform/tenants/t1') {
        return ok({ sessionsRevoked: 2 });
      }
      return ok({});
    });

    expect(
      await screen.findByRole('heading', { name: 'Platform Administration' }),
    ).toBeInTheDocument();

    // Overview counts from server pagination.total
    const overview = screen.getByRole('region', { name: 'Platform overview' });
    expect(await within(overview).findByText('15')).toBeInTheDocument();
    expect(await within(overview).findByText('12')).toBeInTheDocument();
    expect(await within(overview).findByText('1')).toBeInTheDocument();
    expect(await within(overview).findByText('2')).toBeInTheDocument();

    // Search asks the server
    await user.type(screen.getByLabelText('Search businesses'), 'Urban');
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Details for Acme Realty' })).toBeNull();
    });
    expect(
      screen.getAllByRole('button', { name: 'Details for Urban Homes' }).length,
    ).toBeGreaterThan(0);
    await user.clear(screen.getByLabelText('Search businesses'));

    // Open business detail drawer
    const acmeDetails = (
      await screen.findAllByRole('button', { name: 'Details for Acme Realty' })
    )[0];
    expect(acmeDetails).toBeDefined();
    if (acmeDetails) await user.click(acmeDetails);
    const drawer = await screen.findByRole('dialog');
    expect(await within(drawer).findByText('acme-realty')).toBeInTheDocument();
    expect(within(drawer).getByText(/Asia\/Kolkata/)).toBeInTheDocument();

    // Suspend from drawer with confirmation
    await user.click(within(drawer).getByRole('button', { name: 'Suspend business' }));
    await user.click(within(drawer).getByRole('button', { name: 'Confirm suspend' }));
    await waitFor(() => {
      expect(calls).toContainEqual(
        expect.objectContaining({
          method: 'PATCH',
          url: '/platform/tenants/t1',
          body: { status: 'suspended' },
        }),
      );
    });
    await user.click(within(drawer).getByRole('button', { name: /close/i }));

    // Filter by Suspended status
    await user.click(screen.getByRole('button', { name: 'Suspended' }));
    await waitFor(() => {
      expect(calls).toContainEqual(
        expect.objectContaining({
          method: 'GET',
          url: '/platform/tenants',
          params: { page: 1, limit: 20, status: 'suspended' },
        }),
      );
    });
  });

  it('opens Create Business drawer with searchable IANA TimezoneSelector and submits valid payload', async () => {
    const { calls, user } = setup((call) => {
      if (call.url === '/platform/settings') return ok({ signupMode: 'approval' });
      if (call.url === '/platform/tenants' && call.method === 'GET') {
        return ok([], { pagination: { total: 0, page: 1, limit: 20, totalPages: 1 } });
      }
      if (call.url === '/platform/tenants' && call.method === 'POST') {
        return {
          status: 201,
          data: {
            success: true,
            data: {
              tenant: makeTenant({
                name: 'Apex Finance',
                timezone: 'Europe/London',
                country: 'IE',
                currency: 'EUR',
              }),
              admin: {
                id: 'u1',
                name: 'Maya Lin',
                email: 'maya@apex.example',
                role: 'admin',
                status: 'invited',
              },
              inviteEmailSent: true,
              auditRecorded: true,
            },
          },
        };
      }
      return ok({});
    });

    await user.click(await screen.findByRole('button', { name: /Add business/i }));
    const drawer = await screen.findByRole('dialog');

    // Nothing is assumed about where the business is
    const tzCombobox = within(drawer).getByRole('combobox', { name: /Time zone/i });
    expect(tzCombobox).toHaveTextContent('Select a time zone');
    await user.selectOptions(within(drawer).getByLabelText('Country'), 'IE');

    // Search and select Europe/London
    await user.click(tzCombobox);
    await user.type(within(drawer).getByLabelText('Search timezones'), 'London');
    await user.click(within(drawer).getByRole('option', { name: /Europe\/London/i }));
    expect(tzCombobox).toHaveTextContent('Europe/London');

    await user.type(within(drawer).getByLabelText('Business name'), 'Apex Finance');
    await user.selectOptions(within(drawer).getByLabelText('Industry'), 'finance');
    await user.type(within(drawer).getByLabelText('First admin name'), 'Maya Lin');
    await user.type(within(drawer).getByLabelText('First admin email'), 'maya@apex.example');
    await user.click(within(drawer).getByRole('button', { name: 'Create business' }));

    await waitFor(() => {
      expect(calls).toContainEqual(
        expect.objectContaining({
          method: 'POST',
          url: '/platform/tenants',
          body: {
            name: 'Apex Finance',
            country: 'IE',
            currency: 'EUR',
            timezone: 'Europe/London',
            adminName: 'Maya Lin',
            adminEmail: 'maya@apex.example',
            industry: 'finance',
          },
        }),
      );
    });
    expect(
      await within(drawer).findByText(/Apex Finance created\. Invite sent to maya@apex\.example\./),
    ).toBeInTheDocument();
  });
});

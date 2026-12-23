// Phase 4: paging, search, details and the Add Business form of the platform page.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { platformClient } from '../../../lib/api/platformClient';
import { type FakeReply, fakeAdapter } from '../../../test/axiosMock';
import type { TenantListItem, TenantStatus } from '../types';
import { TenantsPage } from './TenantsPage';

const originalAdapter = platformClient.defaults.adapter;
afterEach(() => {
  platformClient.defaults.adapter = originalAdapter;
});

const business = (n: number, more: Partial<TenantListItem> = {}): TenantListItem => ({
  id: `t${String(n)}`,
  name: `Business ${String(n)}`,
  slug: `business-${String(n)}`,
  status: 'active',
  timezone: 'Asia/Kolkata',
  country: 'IN',
  currency: 'INR',
  usage: { agents: 0, leads: 0, lastActiveAt: null },
  createdAt: '2026-12-01T08:00:00.000Z',
  userCounts: { total: 1, admins: 1, agents: 0, active: 1, invited: 0, deactivated: 0 },
  admins: [],
  signup: null,
  ...more,
});
/** 45 active (three pages) and 25 suspended (two pages). */
const businesses = () => [
  ...Array.from({ length: 45 }, (_, i) => business(i + 1)),
  ...Array.from({ length: 25 }, (_, i) => business(i + 101, { status: 'suspended' })),
];

const ok = (data: unknown, extra: Record<string, unknown> = {}): FakeReply => ({
  status: 200,
  data: { success: true, data, ...extra },
});
const fail = (status: number, message: string): FakeReply => ({
  status,
  data: { success: false, error: { code: status === 404 ? 'NOT_FOUND' : 'INTERNAL', message } },
});
interface ListParams {
  page: number;
  limit: number;
  status?: TenantStatus;
  search?: string;
}
type Reply = FakeReply | Promise<FakeReply> | undefined;

/** The page over a fake API that pages, filters and searches like the real one. */
function setup() {
  const server = {
    rows: businesses(),
    lists: [] as ListParams[],
    posts: [] as Record<string, unknown>[],
    onList: (() => undefined) as (params: ListParams) => Reply,
    onDetails: (() => undefined) as (id: string) => Reply,
    onCreate: (body: Record<string, unknown>): Reply =>
      ok({
        tenant: business(900, body),
        admin: { id: 'u1', name: 'A', email: body.adminEmail, status: 'invited', invitation: null },
        inviteEmailSent: true,
        auditRecorded: true,
      }),
  };
  platformClient.defaults.adapter = fakeAdapter((config) => {
    const url = config.url ?? '';
    if (config.method === 'post') {
      const body = JSON.parse(config.data as string) as Record<string, unknown>;
      server.posts.push(body);
      return server.onCreate(body) ?? fail(500, 'No reply set');
    }
    if (url === '/platform/settings') return ok({ signupMode: 'approval' });
    if (url !== '/platform/tenants') {
      const id = url.split('/').at(-1) ?? '';
      const row = server.rows.find((t) => t.id === id);
      return server.onDetails(id) ?? (row ? ok(row) : fail(404, 'Resource not found'));
    }
    const params = config.params as ListParams;
    if (params.limit === 20) server.lists.push(params);
    const special = params.limit === 20 ? server.onList(params) : undefined;
    if (special) return special;
    const { page, limit, status, search } = params;
    const found = server.rows.filter(
      (t) => (!status || t.status === status) && (!search || t.name.includes(search)),
    );
    return ok(found.slice((page - 1) * limit, page * limit), {
      pagination: { total: found.length, page, limit, totalPages: Math.ceil(found.length / limit) },
    });
  });
  const client = new QueryClient({
    // As in the app: a cached answer counts as fresh for 30 s.
    defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
  });
  render(
    <QueryClientProvider client={client}>
      <TenantsPage />
    </QueryClientProvider>,
  );
  const refetch = () => client.invalidateQueries();
  return { server, refetch, user: userEvent.setup() };
}
type User = ReturnType<typeof userEvent.setup>;

function held() {
  let release: (reply: FakeReply) => void = () => undefined;
  const reply = new Promise<FakeReply>((resolve) => (release = resolve));
  return {
    reply,
    release: (r: FakeReply) => {
      release(r);
    },
  };
}

const names = () =>
  within(screen.getByRole('table', { name: 'Businesses' }))
    .getAllByRole('button', { name: /^Business \d+$/ })
    .map((b) => b.textContent);
const shows = (text: string) => screen.findByText(text);
const card = (label: string) =>
  within(screen.getByRole('region', { name: 'Platform overview' })).getByRole('button', {
    name: new RegExp(label),
  });
async function goToPage(user: User, page: number, of: number, total: number) {
  await shows(`Page 1 of ${String(of)} · ${String(total)} total`);
  for (let p = 2; p <= page; p += 1) {
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await shows(`Page ${String(p)} of ${String(of)} · ${String(total)} total`);
  }
}

describe('paging and filters', () => {
  it('goes back to page 1 when an overview card is clicked on a later page', async () => {
    const { server, user } = setup();
    await goToPage(user, 4, 4, 70);
    await user.click(card('Suspended businesses'));
    await shows('Page 1 of 2 · 25 total');
    expect(names()[0]).toBe('Business 101');
    expect(server.lists.at(-1)).toEqual({ page: 1, limit: 20, status: 'suspended' });
    expect(server.lists.filter((l) => l.status === 'suspended').map((l) => l.page)).toEqual([1]);

    // The card already selected, too.
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await shows('Page 2 of 2 · 25 total');
    await user.click(card('Suspended businesses'));
    await shows('Page 1 of 2 · 25 total');
  });

  it('goes back to page 1 when a status is picked above the list', async () => {
    const { user } = setup();
    await goToPage(user, 3, 4, 70);
    await user.click(screen.getByRole('button', { name: 'Active' }));
    await shows('Page 1 of 3 · 45 total');
    expect(names()[0]).toBe('Business 1');
  });

  it('searches all pages, from page 1, and pages through the results', async () => {
    const { server, user } = setup();
    await goToPage(user, 2, 4, 70);
    await user.type(screen.getByLabelText('Search businesses'), 'Business 1');
    await shows('36 total businesses matching “Business 1”.');
    await shows('Page 1 of 2 · 36 total');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await shows('Page 2 of 2 · 36 total');
    expect(names()).toHaveLength(16);
    expect(server.lists.at(-1)).toEqual({ page: 2, limit: 20, search: 'Business 1' });

    // With a status: the search stays, the page doesn't.
    await user.click(screen.getByRole('button', { name: 'Active' }));
    await shows('11 active businesses matching “Business 1”.');
    // A card shows all it counted.
    await user.click(card('Active businesses'));
    await shows('45 active businesses.');
    expect(screen.getByLabelText('Search businesses')).toHaveValue('');
  });

  it('says when nothing matches, and clears the search', async () => {
    const { user } = setup();
    await shows('70 total businesses.');
    await user.type(screen.getByLabelText('Search businesses'), 'Nowhere');
    await shows('No matching businesses');
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    await shows('70 total businesses.');
  });

  it('moves to the last page when the current one no longer exists', async () => {
    const { server, refetch, user } = setup();
    await goToPage(user, 4, 4, 70);
    server.rows = server.rows.slice(0, 30);
    await refetch();
    await shows('Page 2 of 2 · 30 total');
    expect(names()).toHaveLength(10);
  });

  it("never shows one status's businesses under another", async () => {
    const { server, user } = setup();
    await shows('70 total businesses.');
    const { reply, release } = held();
    server.onList = (params) => (params.status === 'suspended' ? reply : undefined);
    await user.click(screen.getByRole('button', { name: 'Suspended' }));
    expect(await screen.findByText('Loading businesses')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Businesses' })).toBeNull();
    release(ok([business(101)], { pagination: { total: 1, page: 1, limit: 20, totalPages: 1 } }));
    await shows('1 suspended business.');
  });

  it('keeps the filters usable after a failed load, and retries', async () => {
    const { server, user } = setup();
    await shows('70 total businesses.');
    server.onList = () => fail(500, 'List is down');
    await user.click(screen.getByRole('button', { name: 'Suspended' }));
    await shows('List is down');
    expect(screen.getByRole('button', { name: 'Active' })).toBeEnabled();
    server.onList = () => undefined;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await shows('25 suspended businesses.');
  });
});

describe('business details', () => {
  const open = async (user: User, n: number) => {
    const name = `Details for Business ${String(n)}`;
    const [button] = await screen.findAllByRole('button', { name });
    if (button) await user.click(button);
    return within(await screen.findByRole('dialog'));
  };

  it('shows that it is loading, not what the list said, until the server answers', async () => {
    const { server, user } = setup();
    const { reply, release } = held();
    server.onDetails = () => reply;
    const drawer = await open(user, 1);
    expect(drawer.getByRole('status')).toHaveTextContent('Loading business details');
    expect(drawer.getByRole('heading', { name: 'Business 1' })).toBeInTheDocument();
    expect(drawer.queryByText('active')).toBeNull();
    expect(drawer.queryByRole('button', { name: 'Suspend business' })).toBeNull();
    release(ok(business(1, { status: 'suspended' }))); // changed since the list was loaded
    expect(await drawer.findByRole('button', { name: 'Reactivate business' })).toBeVisible();
    expect(drawer.queryByRole('status')).toBeNull();
  });

  it('asks again on every opening, and never shows the earlier answer or another business', async () => {
    const { server, user } = setup();
    let drawer = await open(user, 1);
    expect(await drawer.findByText('business-1')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    const { reply, release } = held();
    server.onDetails = () => reply;
    for (const n of [2, 1]) {
      drawer = await open(user, n);
      expect(drawer.getByRole('status')).toHaveTextContent('Loading business details');
      expect(drawer.queryByText('business-1')).toBeNull();
      if (n === 2) await user.keyboard('{Escape}');
    }
    release(ok(business(1, { slug: 'renamed' })));
    expect(await drawer.findByText('renamed')).toBeInTheDocument();
  });

  it('shows a failure with a retry, and no actions', async () => {
    const { server, user } = setup();
    server.onDetails = () => fail(500, 'Details are down');
    const drawer = await open(user, 1);
    expect(await drawer.findByRole('alert')).toHaveTextContent('Details are down');
    expect(drawer.queryByRole('button', { name: 'Suspend business' })).toBeNull();
    server.onDetails = () => undefined;
    await user.click(drawer.getByRole('button', { name: 'Try again' }));
    expect(await drawer.findByText('business-1')).toBeInTheDocument();
    expect(drawer.queryByRole('alert')).toBeNull();
  });

  it('keeps what it has loaded when a later refresh fails, and says so', async () => {
    const { server, refetch, user } = setup();
    const drawer = await open(user, 1);
    await drawer.findByText('business-1');
    server.onDetails = () => fail(500, 'Details are down');
    await refetch();
    expect(await drawer.findByRole('alert')).toHaveTextContent(/may be out of date/);
    expect(drawer.getByText('business-1')).toBeInTheDocument();
  });

  it('says when the business is gone, also after it was loaded', async () => {
    const { server, refetch, user } = setup();
    const drawer = await open(user, 1);
    await drawer.findByText('business-1');
    server.onDetails = () => fail(404, 'Resource not found');
    await refetch();
    expect(await drawer.findByText('This business no longer exists')).toBeInTheDocument();
    expect(drawer.queryByText('business-1')).toBeNull();
    expect(drawer.queryByRole('button', { name: 'Suspend business' })).toBeNull();
  });
});

describe('Add Business', () => {
  const openForm = async (user: User) => {
    await user.click(await screen.findByRole('button', { name: 'Add business' }));
    return within(await screen.findByRole('dialog', { name: 'Add a business' }));
  };
  type Form = Awaited<ReturnType<typeof openForm>>;
  const timezone = (form: Form) => form.getByRole('combobox', { name: 'Time zone' });
  const currencies = (form: Form) =>
    within(form.getByLabelText('Currency'))
      .getAllByRole<HTMLOptionElement>('option')
      .map((o) => o.value);
  async function fillNames(user: User, form: Form) {
    await user.type(form.getByLabelText('Business name'), 'Harbour Homes');
    await user.type(form.getByLabelText('First admin name'), 'Maya');
    await user.type(form.getByLabelText('First admin email'), 'maya@harbour.example');
  }
  const submit = (user: User, form: Form) =>
    user.click(form.getByRole('button', { name: 'Create business' }));

  it('assumes no country, and asks for one', async () => {
    const { server, user } = setup();
    const form = await openForm(user);
    expect(form.getByLabelText('Country')).toHaveValue('');
    expect(form.getByLabelText('Currency')).toHaveValue('');
    expect(timezone(form)).toHaveTextContent('Select a time zone');
    await fillNames(user, form);
    await submit(user, form);
    expect(await form.findByLabelText('Country')).toHaveAccessibleDescription('Select a country');
    expect(timezone(form)).toHaveAccessibleDescription('Select a time zone');
    expect(server.posts).toEqual([]);
  });

  it('offers only the currencies of the country, and sends the ones chosen', async () => {
    const { server, user } = setup();
    const form = await openForm(user);
    const country = form.getByLabelText('Country');
    await user.selectOptions(country, 'India');
    expect(currencies(form)).toEqual(['INR']);
    expect(timezone(form)).toHaveTextContent('Asia/Kolkata');

    await user.selectOptions(country, 'United Arab Emirates');
    expect(currencies(form)).toEqual(['AED']);
    expect(form.getByLabelText('Currency')).toHaveValue('AED');
    expect(timezone(form)).toHaveTextContent('Asia/Dubai');

    await user.selectOptions(country, 'Cambodia');
    await user.selectOptions(form.getByLabelText('Currency'), 'USD');
    await fillNames(user, form);
    await submit(user, form);
    await form.findByText(/Harbour Homes created/);
    expect(server.posts).toEqual([
      expect.objectContaining({ country: 'KH', currency: 'USD', timezone: 'Asia/Phnom_Penh' }),
    ]);
    expect(form.getByLabelText('Country')).toHaveValue('');
  });

  it('keeps a time zone picked by hand, and asks when a country has several', async () => {
    const { user } = setup();
    const form = await openForm(user);
    await user.selectOptions(form.getByLabelText('Country'), 'United States');
    expect(timezone(form)).toHaveTextContent('Select a time zone');
    await user.click(timezone(form));
    await user.keyboard('new york{Enter}');
    await user.selectOptions(form.getByLabelText('Country'), 'India');
    expect(timezone(form)).toHaveTextContent('America/New_York');
  });

  it('says so when an older backend ignored the country', async () => {
    const { server, user } = setup();
    server.onCreate = () =>
      ok({
        tenant: business(900, { name: 'Harbour Homes' }),
        admin: { id: 'u1', name: 'Maya', email: 'maya@harbour.example', status: 'invited' },
        inviteEmailSent: true,
        auditRecorded: true,
      });
    const form = await openForm(user);
    await user.selectOptions(form.getByLabelText('Country'), 'United Kingdom');
    await fillNames(user, form);
    await submit(user, form);
    expect(await form.findByText(/saved with country IN and currency INR/)).toBeInTheDocument();
  });

  it('finds a time zone by keyboard, once each, and Escape closes only the list', async () => {
    const { user } = setup();
    const form = await openForm(user);
    timezone(form).focus();
    await user.keyboard('{ArrowDown}');
    const search = form.getByRole('combobox', { name: 'Search timezones' });
    await waitFor(() => {
      expect(search).toHaveFocus();
    });
    expect(form.getAllByRole('option').length).toBeGreaterThan(400);
    await user.keyboard('calcutta');
    const [only, ...others] = within(form.getByRole('listbox')).getAllByRole('option');
    expect(others).toEqual([]);
    expect(only).toHaveTextContent('Asia/Kolkata');
    expect(search).toHaveAttribute('aria-activedescendant', only?.id);

    await user.keyboard('{Escape}');
    expect(form.queryByRole('listbox')).toBeNull();
    expect(timezone(form)).toHaveFocus();
    expect(screen.getByRole('dialog', { name: 'Add a business' })).toBeInTheDocument();

    await user.keyboard('{ArrowDown}');
    await user.type(form.getByRole('combobox', { name: 'Search timezones' }), 'zzz{Enter}');
    expect(form.getByText('No matching time zones.')).toBeInTheDocument();
    await user.clear(form.getByRole('combobox', { name: 'Search timezones' }));
    await user.keyboard('london{Enter}');
    expect(timezone(form)).toHaveTextContent('Europe/London');
    expect(timezone(form)).toHaveFocus();
  });

  it('stays open, with what was typed, on Escape and on a click outside', async () => {
    const { user } = setup();
    const form = await openForm(user);
    const backdrop = () => {
      const el = screen.getByRole('dialog', { name: 'Add a business' }).previousElementSibling;
      if (!el) throw new Error('no backdrop');
      return el;
    };
    await user.keyboard('{Escape}');
    await user.click(backdrop());
    await user.type(form.getByLabelText('Business name'), 'Harbour');
    await user.keyboard('{Escape}');
    await user.click(backdrop());
    expect(form.getByLabelText('Business name')).toHaveValue('Harbour');
  });

  it('the close button asks before discarding what was typed', async () => {
    const { user } = setup();
    let form = await openForm(user);
    const close = () => user.click(screen.getByRole('button', { name: 'Close add a business' }));
    await user.type(form.getByLabelText('Business name'), 'Harbour');
    await close();
    await screen.findByRole('alertdialog', { name: 'Discard this business?' });
    await user.keyboard('{Escape}'); // answers the question only
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(form.getByLabelText('Business name')).toHaveValue('Harbour');
    await close();
    await user.click(await screen.findByRole('button', { name: 'Discard' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    // Nothing left of it, and nothing to ask about.
    form = await openForm(user);
    expect(form.getByLabelText('Business name')).toHaveValue('');
    await close();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it("can't be closed while the business is being created", async () => {
    const { server, user } = setup();
    const { reply, release } = held();
    server.onCreate = () => reply;
    const form = await openForm(user);
    await user.selectOptions(form.getByLabelText('Country'), 'India');
    await fillNames(user, form);
    await submit(user, form);
    await waitFor(() => {
      expect(server.posts).toHaveLength(1);
    });
    await user.click(screen.getByRole('button', { name: 'Close add a business' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    release(fail(500, 'Something broke'));
    expect(await form.findByRole('alert')).toHaveTextContent('Something broke');
    expect(form.getByLabelText('Business name')).toHaveValue('Harbour Homes');
  });
});

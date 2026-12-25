import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it } from 'vitest';
import { platformClient } from '../../../lib/api/platformClient';
import { type FakeReply, fakeAdapter } from '../../../test/axiosMock';
import { TenantsPage } from '../pages/TenantsPage';
import type { Invitation, InvitationStatus, TenantAdmin, TenantListItem } from '../types';

const originalAdapter = platformClient.defaults.adapter;
afterEach(() => {
  platformClient.defaults.adapter = originalAdapter;
});

const invitation = (status: InvitationStatus, more: Partial<Invitation> = {}): Invitation => ({
  status,
  createdAt: '2026-12-20T10:00:00.000Z',
  sentAt: status === 'failed' || status === 'not_sent' ? null : '2026-12-20T10:00:00.000Z',
  expiresAt: '2026-12-23T10:00:00.000Z',
  acceptedAt: null,
  failureReason: status === 'failed' ? 'service_refused' : null,
  ...more,
});
const makeAdmin = (more: Partial<TenantAdmin> = {}): TenantAdmin => ({
  id: 'u1',
  name: 'Asha Mehta',
  email: 'asha@acme.example',
  status: 'invited',
  invitation: invitation('failed'),
  ...more,
});
const makeTenant = (admins: TenantAdmin[], more: Partial<TenantListItem> = {}): TenantListItem => ({
  id: 't1',
  name: 'Acme Realty',
  slug: 'acme-realty',
  status: 'active',
  timezone: 'Asia/Kolkata',
  country: 'IN',
  currency: 'INR',
  industry: 'real_estate',
  usage: { agents: 0, leads: 0, lastActiveAt: null },
  createdAt: '2026-12-01T08:00:00.000Z',
  userCounts: { total: 1, admins: 1, agents: 0, active: 0, invited: 1, deactivated: 0 },
  admins,
  signup: null,
  ...more,
});

const ok = (data: unknown, extra: Record<string, unknown> = {}): FakeReply => ({
  status: 200,
  data: { success: true, data, ...extra },
});
const fail = (status: number, code: string, message: string, details?: object): FakeReply => ({
  status,
  data: { success: false, error: { code, message, ...(details ? { details } : {}) } },
});

type Post = () => FakeReply | Promise<FakeReply>;

/** The page over a fake API whose one business can change between requests. */
function setup(initial: TenantListItem, post: Post = () => ok({})) {
  const server = { tenant: initial, posts: [] as string[] };
  platformClient.defaults.adapter = fakeAdapter((config) => {
    const url = config.url ?? '';
    if (config.method === 'post') {
      server.posts.push(url);
      return post();
    }
    if (url === '/platform/settings') return ok({ signupMode: 'approval' });
    if (url === '/platform/tenants/t1') return ok(server.tenant);
    const params = config.params as { status?: string };
    const rows = params.status === 'pending' ? [] : [server.tenant];
    return ok(rows, { pagination: { total: rows.length, page: 1, limit: 20, totalPages: 1 } });
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <TenantsPage />
    </QueryClientProvider>,
  );
  return { server, user: userEvent.setup() };
}
async function openDetails(user: ReturnType<typeof userEvent.setup>) {
  const buttons = await screen.findAllByRole('button', { name: 'Details for Acme Realty' });
  if (buttons[0]) await user.click(buttons[0]);
  const drawer = await screen.findByRole('dialog');
  return within(await within(drawer).findByRole('region', { name: 'Business admins' }));
}
const sent = (status: 'pending' | 'failed', auditRecorded = true) =>
  ok({
    admin: makeAdmin({ invitation: invitation(status) }),
    inviteEmailSent: status === 'pending',
    auditRecorded,
  });

describe('business admins', () => {
  it('shows the first admin and their invitation in the list', async () => {
    setup(makeTenant([makeAdmin(), makeAdmin({ id: 'u2', name: 'Ravi' })]));
    const table = await screen.findByRole('table', { name: 'Businesses' });
    expect(within(table).getByText('asha@acme.example')).toBeInTheDocument();
    expect(within(table).getByText('Not joined yet')).toBeInTheDocument();
    expect(within(table).getByText('Invite failed')).toBeInTheDocument();
    expect(within(table).getByText('+1 more')).toBeInTheDocument();
  });

  it.each([
    ['pending', 'Invite sent', /The link works until/],
    ['failed', 'Invite failed', /refused the request/],
    ['expired', 'Invite expired', /The link expired/],
    ['not_sent', 'Invite not sent', /no record that the email was sent/],
  ] as const)('explains a %s invitation and offers to resend it', async (status, badge, text) => {
    const { user } = setup(makeTenant([makeAdmin({ invitation: invitation(status) })]));
    const section = await openDetails(user);
    expect(section.getByText('Not joined yet')).toBeInTheDocument();
    expect(section.getByText(badge)).toBeInTheDocument();
    expect(section.getByText(text)).toBeInTheDocument();
    expect(section.getByRole('button', { name: 'Resend invite to Asha Mehta' })).toBeEnabled();
  });

  it('lists every admin, and offers no resend to those who joined or were deactivated', async () => {
    const { user } = setup(
      makeTenant([
        makeAdmin({ status: 'active', invitation: invitation('accepted') }),
        makeAdmin({ id: 'u2', name: 'Priya', status: 'active', invitation: null }),
        makeAdmin({ id: 'u3', name: 'Ravi', status: 'deactivated', invitation: null }),
      ]),
    );
    const section = await openDetails(user);
    expect(section.getAllByRole('listitem')).toHaveLength(3);
    expect(section.getByText('Invite accepted')).toBeInTheDocument();
    expect(section.getAllByText('No invitation on record')).toHaveLength(2);
    expect(section.queryByRole('button')).toBeNull();
  });

  it('handles a business with no admin, and one that is suspended', async () => {
    const { server, user } = setup(makeTenant([]));
    const section = await openDetails(user);
    expect(section.getByText('No admin')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    server.tenant = makeTenant([makeAdmin()], { status: 'suspended' });
    const again = await openDetails(user);
    expect(await again.findByText(/Activate the business/)).toBeInTheDocument();
    expect(again.queryByRole('button')).toBeNull();
  });
});

describe('resending an invite', () => {
  async function confirm(user: ReturnType<typeof userEvent.setup>) {
    const section = await openDetails(user);
    await user.click(section.getByRole('button', { name: 'Resend invite to Asha Mehta' }));
    return section;
  }

  it('asks first, sends once however often it is clicked, then shows the new status', async () => {
    let release: (reply: FakeReply) => void = () => undefined;
    const { server, user } = setup(
      makeTenant([makeAdmin()]),
      () =>
        new Promise<FakeReply>((resolve) => {
          release = resolve;
        }),
    );
    const section = await confirm(user);
    expect(server.posts).toEqual([]);
    expect(section.getByText(/Any link sent earlier stops working/)).toBeInTheDocument();
    await user.dblClick(section.getByRole('button', { name: 'Send new invite' }));
    await waitFor(() => {
      expect(server.posts).toEqual(['/platform/tenants/t1/admins/u1/resend-invite']);
    });
    server.tenant = makeTenant([makeAdmin({ invitation: invitation('pending') })]);
    release(sent('pending'));
    expect(await section.findByText(/New invite sent to asha@acme\.example/)).toBeInTheDocument();
    expect(await section.findByText('Invite sent')).toBeInTheDocument();
    expect(section.queryByText('Invite failed')).toBeNull();
    expect(server.posts).toHaveLength(1);
  });

  it('can be cancelled', async () => {
    const { server, user } = setup(makeTenant([makeAdmin()]));
    const section = await confirm(user);
    await user.click(section.getByRole('button', { name: 'Cancel' }));
    expect(section.queryByRole('button', { name: 'Send new invite' })).toBeNull();
    expect(server.posts).toEqual([]);
  });

  it('never reports a failed email as sent', async () => {
    const { user } = setup(makeTenant([makeAdmin()]), () => sent('failed'));
    const section = await confirm(user);
    await user.click(section.getByRole('button', { name: 'Send new invite' }));
    expect(await section.findByText(/was not sent/)).toBeInTheDocument();
    expect(section.queryByText(/New invite sent/)).toBeNull();
  });

  it.each([
    [
      429,
      'RATE_LIMIT_EXCEEDED',
      'An invite was just sent or tried. Wait 42 seconds, then try again.',
    ],
    [409, 'CONFLICT', 'This admin has already accepted their invite.'],
  ])('shows the reason for a %i', async (status, code, message) => {
    const { user } = setup(makeTenant([makeAdmin()]), () => fail(status, code, message));
    const section = await confirm(user);
    await user.click(section.getByRole('button', { name: 'Send new invite' }));
    expect(await section.findByRole('alert')).toHaveTextContent(message);
  });

  it('does not claim either outcome when no answer comes back', async () => {
    const { user } = setup(makeTenant([makeAdmin()]), () => {
      throw new AxiosError('timeout', 'ECONNABORTED');
    });
    const section = await confirm(user);
    await user.click(section.getByRole('button', { name: 'Send new invite' }));
    expect(await section.findByRole('alert')).toHaveTextContent(/may have been sent/);
  });
});

describe('adding a business', () => {
  async function submit(post: Post) {
    const { server, user } = setup(makeTenant([makeAdmin()]), post);
    await user.click(await screen.findByRole('button', { name: /Add business/i }));
    const drawer = within(await screen.findByRole('dialog'));
    await user.type(drawer.getByLabelText('Business name'), 'Apex');
    await user.selectOptions(drawer.getByLabelText('Country'), 'India');
    await user.type(drawer.getByLabelText('First admin name'), 'Maya');
    await user.type(drawer.getByLabelText('First admin email'), 'asha@acme.example');
    await user.click(drawer.getByRole('button', { name: 'Create business' }));
    return { drawer, server };
  }
  const createdWith = (status: 'pending' | 'failed', auditRecorded = true): FakeReply => ({
    status: 201,
    data: {
      success: true,
      data: {
        tenant: makeTenant([], { name: 'Apex' }),
        admin: makeAdmin({ invitation: invitation(status) }),
        inviteEmailSent: status === 'pending',
        auditRecorded,
      },
    },
  });

  it('separates a created business from an invite that failed', async () => {
    const { drawer } = await submit(() => createdWith('failed'));
    const notice = await drawer.findByText(/Apex was created, but the invite/);
    expect(notice).toHaveTextContent(/open its details to resend/);
  });

  it('new backend, email timed out: not called unsent, and can be resent', async () => {
    const { drawer } = await submit(() => {
      const reply = createdWith('failed');
      const { data } = reply.data as { data: { admin: TenantAdmin } };
      data.admin.invitation = invitation('failed', { failureReason: 'timeout' });
      return reply;
    });
    const notice = await drawer.findByText(/could not be confirmed/);
    expect(notice).toHaveTextContent(/may still arrive/);
    expect(notice).toHaveTextContent(/open its details to resend/);
    expect(notice).not.toHaveTextContent(/was not sent/);
  });

  it('old backend, email failed: resend is promised only after the backend update', async () => {
    const { drawer } = await submit(() => ({
      status: 201,
      data: {
        success: true,
        data: {
          tenant: { ...makeTenant([]), name: 'Apex', admins: undefined },
          admin: { id: 'u9', name: 'Maya', email: 'asha@acme.example', status: 'invited' },
          inviteEmailSent: false,
        },
      },
    }));
    const notice = await drawer.findByText(/Apex was created successfully/);
    expect(notice).toHaveTextContent(/asha@acme\.example could not be confirmed/);
    expect(notice).toHaveTextContent(/available after the backend update/);
    expect(notice).not.toHaveTextContent(/open its details|was not sent|Invite sent|audit log/);
  });

  it('a delivered invite gets no warning and no resend instructions', async () => {
    const { drawer } = await submit(() => createdWith('pending'));
    const notice = await drawer.findByText('Apex created. Invite sent to asha@acme.example.');
    expect(notice).not.toHaveTextContent(/resend|confirmed|not sent/i);
  });

  it('mentions a missing audit entry without calling it a failure', async () => {
    const { drawer } = await submit(() => createdWith('pending', false));
    expect(await drawer.findByText(/Apex created\. Invite sent.*audit log/)).toBeInTheDocument();
  });

  it('says a repeated request already worked', async () => {
    const { drawer } = await submit(() =>
      fail(409, 'CONFLICT', 'Apex was already created with this admin.', {
        existingTenantId: 't9',
      }),
    );
    expect(await drawer.findByRole('alert')).toHaveTextContent('already created');
  });

  it('still points at the email field when the address is taken elsewhere', async () => {
    const { drawer } = await submit(() => fail(409, 'CONFLICT', 'A user with this email exists'));
    expect(await drawer.findByText('This email already has an account')).toBeInTheDocument();
  });

  it.each([
    [
      'no answer',
      () => {
        throw new AxiosError('Network Error', 'ERR_NETWORK');
      },
    ],
    ['a bad gateway', () => ({ status: 502, data: '<html></html>' })],
    ['a gateway timeout', () => ({ status: 504, data: '<html></html>' })],
  ] as [string, Post][])('warns that it may exist after %s', async (_what, post) => {
    const { drawer } = await submit(post);
    expect(await drawer.findByRole('alert')).toHaveTextContent(/may have been created/);
    expect(drawer.queryByText(/Invite sent|was not sent|resend/i)).toBeNull();
  });
});

// Vercel and Render deploy separately, so this page can meet the backend from before `admins`,
// `auditRecorded` and GET /platform/tenants/:id existed.
describe('with the old or the new backend', () => {
  const notFound = fail(404, 'NOT_FOUND', 'Resource not found');

  /** `row` is one business as that backend lists it; `one` is its answer for a single business. */
  function serve(row: TenantListItem, one: FakeReply, post: Post = () => ok({})) {
    const calls: string[] = [];
    platformClient.defaults.adapter = fakeAdapter((config) => {
      const url = config.url ?? '';
      calls.push(`${config.method ?? ''} ${url}`);
      if (config.method === 'post') return post();
      if (config.method === 'patch') return ok({ sessionsRevoked: 0 });
      if (url === '/platform/settings') return ok({ signupMode: 'approval' });
      if (url === '/platform/tenants/t1') return one;
      const pending = (config.params as { status?: string }).status === 'pending';
      return ok(pending ? [] : [row], {
        pagination: { total: pending ? 0 : 1, page: 1, limit: 20, totalPages: 1 },
      });
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <TenantsPage />
      </QueryClientProvider>,
    );
    return { calls, user: userEvent.setup() };
  }
  function oldRow(): TenantListItem {
    const row = makeTenant([]);
    delete row.admins;
    return row;
  }
  const table = () => screen.findByRole('table', { name: 'Businesses' });

  it('old backend: the list, the drawer and its actions still work', async () => {
    const { calls, user } = serve(oldRow(), notFound);
    expect(within(await table()).getByText('Acme Realty')).toBeInTheDocument();
    expect(within(await table()).getByText('Admin information unavailable')).toBeInTheDocument();

    const section = await openDetails(user);
    await waitFor(() => {
      expect(calls).toContain('get /platform/tenants/t1');
    });
    expect(section.getByText('Admin information unavailable')).toBeInTheDocument();
    expect(section.queryByRole('button')).toBeNull();
    const drawer = within(screen.getByRole('dialog'));
    expect(drawer.getByText('acme-realty')).toBeInTheDocument();
    expect(drawer.queryByRole('alert')).toBeNull();

    await user.click(drawer.getByRole('button', { name: 'Suspend business' }));
    await user.click(drawer.getByRole('button', { name: 'Confirm suspend' }));
    await waitFor(() => {
      expect(calls).toContain('patch /platform/tenants/t1');
    });
  });

  it('old backend: adding a business succeeds with no false audit warning', async () => {
    const { user } = serve(oldRow(), notFound, () => ({
      status: 201,
      data: {
        success: true,
        data: {
          tenant: { ...oldRow(), name: 'Apex' },
          admin: {
            id: 'u9',
            name: 'Maya',
            email: 'maya@apex.example',
            role: 'admin',
            status: 'invited',
          },
          inviteEmailSent: true,
        },
      },
    }));
    await user.click(await screen.findByRole('button', { name: /Add business/i }));
    const drawer = within(await screen.findByRole('dialog'));
    await user.type(drawer.getByLabelText('Business name'), 'Apex');
    await user.selectOptions(drawer.getByLabelText('Country'), 'India');
    await user.type(drawer.getByLabelText('First admin name'), 'Maya');
    await user.type(drawer.getByLabelText('First admin email'), 'maya@apex.example');
    await user.click(drawer.getByRole('button', { name: 'Create business' }));
    const notice = await drawer.findByText(/Apex created\. Invite sent to maya@apex\.example\./);
    expect(notice).not.toHaveTextContent(/audit log/);
  });

  it('the backend is updated while the page is open: the drawer picks up the admins', async () => {
    const { user } = serve(oldRow(), ok(makeTenant([makeAdmin()])));
    const section = await openDetails(user);
    expect(await section.findByText('Asha Mehta')).toBeInTheDocument();
    expect(section.queryByText('Admin information unavailable')).toBeNull();
  });

  const second = makeAdmin({ id: 'u2', name: 'Ravi Krishnan', email: 'ravi@acme.example' });
  it.each([
    ['no admins', [], 'No admin', 0],
    ['one admin', [makeAdmin()], 'Asha Mehta', 1],
    ['several admins', [makeAdmin(), second], '+1 more', 2],
  ] as [string, TenantAdmin[], string, number][])(
    'new backend, %s: list and drawer',
    async (_what, admins, inList, inDrawer) => {
      const { user } = serve(makeTenant(admins), ok(makeTenant(admins)));
      expect(within(await table()).getByText(inList)).toBeInTheDocument();
      const section = await openDetails(user);
      expect(section.queryAllByRole('listitem')).toHaveLength(inDrawer);
      for (const admin of admins) expect(section.getByText(admin.name)).toBeInTheDocument();
      if (inDrawer === 0) expect(section.getByText('No admin')).toBeInTheDocument();
      expect(screen.queryByText('Admin information unavailable')).toBeNull();
    },
  );

  it.each([
    ['a server error, old backend', oldRow(), fail(500, 'INTERNAL_ERROR', 'Something went wrong')],
    ['a server error, new backend', makeTenant([makeAdmin()]), fail(500, 'INTERNAL_ERROR', 'Oops')],
  ])('shows %s in the drawer instead of old details', async (_what, row, reply) => {
    const { user } = serve(row, reply);
    const [details] = await screen.findAllByRole('button', { name: 'Details for Acme Realty' });
    if (details) await user.click(details);
    const drawer = within(await screen.findByRole('dialog'));
    expect(await drawer.findByRole('alert')).toHaveTextContent(/didn't load/);
    expect(drawer.queryByRole('region', { name: 'Business admins' })).toBeNull();
  });
});

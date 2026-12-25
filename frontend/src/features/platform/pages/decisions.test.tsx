// Approving and rejecting from the queue, the list and the details drawer (PRD AUTH-10):
// the result stays visible, dialogs stay put, and nothing is sent twice.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it } from 'vitest';
import { platformClient } from '../../../lib/api/platformClient';
import { type FakeReply, fakeAdapter } from '../../../test/axiosMock';
import type { TenantListItem } from '../types';
import { TenantsPage } from './TenantsPage';

const originalAdapter = platformClient.defaults.adapter;
afterEach(() => {
  platformClient.defaults.adapter = originalAdapter;
});

function signup(id: string, name: string, overrides: Partial<TenantListItem> = {}): TenantListItem {
  return {
    id,
    name,
    slug: id,
    status: 'pending',
    timezone: 'Asia/Kolkata',
    country: 'IN',
    currency: 'INR',
    industry: 'education',
    usage: { agents: 0, leads: 0, lastActiveAt: null },
    createdAt: '2026-12-18T08:00:00.000Z',
    userCounts: { total: 1, admins: 1, agents: 0, active: 1, invited: 0, deactivated: 0 },
    admins: [],
    signup: { emailVerified: true, decidedAt: null, rejectionReason: null, owner: null },
    ...overrides,
  };
}

const fail = (status: number, code: string, message: string): FakeReply => ({
  status,
  data: { success: false, error: { code, message } },
});

/** A small server: decisions change its rows, unless `answer` replaces the reply. */
function serve(initial: TenantListItem[]) {
  const server = {
    rows: initial,
    posts: [] as { url: string; body: unknown }[],
    answer: null as (() => FakeReply | Promise<FakeReply>) | null,
    /** Like a backend without GET /tenants/:id. */
    noDetails: false,
    listDown: false,
    decide(id: string, status: TenantListItem['status']): FakeReply {
      server.rows = server.rows.map((t) => (t.id === id ? { ...t, status } : t));
      return {
        status: 200,
        data: { success: true, data: { tenant: { id, status }, emailSent: true } },
      };
    },
  };
  platformClient.defaults.adapter = fakeAdapter((config) => {
    const url = config.url ?? '';
    if (config.method === 'post') {
      server.posts.push({ url, body: JSON.parse(config.data as string) });
      if (server.answer) return server.answer();
      const [, id = '', action] = /tenants\/(\w+)\/(\w+)/.exec(url) ?? [];
      return server.decide(id, action === 'approve' ? 'active' : 'rejected');
    }
    if (url === '/platform/settings') {
      return { status: 200, data: { success: true, data: { signupMode: 'approval' } } };
    }
    if (url === '/platform/tenants') {
      if (server.listDown) return fail(500, 'INTERNAL', 'List is down');
      const { status } = config.params as { status?: string };
      const data = server.rows.filter((t) => status === undefined || t.status === status);
      const pagination = { total: data.length, page: 1, limit: 20, totalPages: 1 };
      return { status: 200, data: { success: true, data, pagination } };
    }
    const one = server.rows.find((t) => url.endsWith(`/${t.id}`));
    return one && !server.noDetails
      ? { status: 200, data: { success: true, data: one } }
      : fail(404, 'NOT_FOUND', 'Route not found');
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <TenantsPage />
    </QueryClientProvider>,
  );
  const refetch = () => queryClient.invalidateQueries();
  return { server, refetch, user: userEvent.setup() };
}

function held() {
  let release: (reply: FakeReply) => void = () => undefined;
  const reply = new Promise<FakeReply>((resolve) => (release = resolve));
  return {
    reply: () => reply,
    release: (r: FakeReply) => {
      release(r);
    },
  };
}

const queue = () => screen.findByRole('region', { name: 'Waiting for approval' });
const openDetails = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  const [button] = await screen.findAllByRole('button', { name: `Details for ${name}` });
  if (!button) throw new Error('no details button');
  await user.click(button);
  return within(await screen.findByRole('dialog'));
};

describe('approval queue', () => {
  it('keeps the confirmation after the last signup is approved and the list refreshed', async () => {
    const { server, refetch, user } = serve([signup('t1', 'Alpha')]);
    await user.click(await within(await queue()).findByRole('button', { name: 'Approve Alpha' }));
    const done = 'Alpha is approved. The owner has been emailed.';
    expect(await screen.findByText(done)).toBeInTheDocument();
    await refetch();
    expect(screen.getByText(done)).toBeInTheDocument();
    expect(screen.getByText('0 to review')).toBeInTheDocument();
    expect(server.posts).toEqual([
      { url: '/platform/tenants/t1/approve', body: { expectedStatus: 'pending' } },
    ]);
  });

  it('confirms a rejection, and its dialog does not come back with the next signup', async () => {
    const { server, refetch, user } = serve([signup('t1', 'Alpha')]);
    await user.click(await screen.findByRole('button', { name: 'Reject Alpha' }));
    await user.click(screen.getByRole('button', { name: 'Reject business' }));
    expect(
      await screen.findByText('Alpha is rejected. The owner has been emailed.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    server.rows = [...server.rows, signup('t2', 'Beta')];
    await refetch();
    expect(await screen.findByRole('button', { name: 'Reject Beta' })).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('keeps the reject dialog and its text while the list changes or fails around it', async () => {
    const { server, refetch, user } = serve([signup('t1', 'Alpha')]);
    await user.click(await screen.findByRole('button', { name: 'Reject Alpha' }));
    await user.type(screen.getByLabelText('Reason (optional)'), 'Not a school');
    server.rows = [];
    await refetch();
    server.listDown = true;
    await refetch();
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByLabelText('Reason (optional)')).toHaveValue('Not a school');
  });

  it('sends a double click once, and stays open until the server answers', async () => {
    const { server, user } = serve([signup('t1', 'Alpha'), signup('t2', 'Beta')]);
    const { reply, release } = held();
    server.answer = reply;
    await user.click(await screen.findByRole('button', { name: 'Reject Alpha' }));
    await user.dblClick(screen.getByRole('button', { name: 'Reject business' }));
    expect(screen.getByRole('button', { name: 'Reject business' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    release(server.decide('t1', 'rejected'));
    expect(await screen.findByText(/Alpha is rejected/)).toBeInTheDocument();
    expect(server.posts).toHaveLength(1);

    const second = held();
    server.answer = second.reply;
    await user.dblClick(screen.getByRole('button', { name: 'Approve Beta' }));
    expect(screen.getByRole('button', { name: 'Reject Beta' })).toBeDisabled();
    second.release(server.decide('t2', 'active'));
    expect(await screen.findByText(/Beta is approved/)).toBeInTheDocument();
    expect(server.posts).toHaveLength(2);
  });

  it('says so when someone else decided first, and removes the business', async () => {
    const { server, user } = serve([signup('t1', 'Alpha')]);
    server.answer = () => {
      server.decide('t1', 'active');
      return fail(409, 'CONFLICT', 'This business has already been approved.');
    };
    await user.click(await screen.findByRole('button', { name: 'Reject Alpha' }));
    await user.click(screen.getByRole('button', { name: 'Reject business' }));
    const dialog = within(await screen.findByRole('alertdialog'));
    expect(await dialog.findByRole('alert')).toHaveTextContent('already been approved');
    expect(dialog.queryByRole('button', { name: 'Reject business' })).toBeNull();
    const [, close] = dialog.getAllByRole('button', { name: 'Close' });
    if (close) await user.click(close);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByText(/is rejected/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reject Alpha' })).toBeNull();
  });

  it.each([
    ['502', () => ({ status: 502, data: '<html></html>' })],
    ['504', () => ({ status: 504, data: '<html></html>' })],
    [
      'no answer',
      () => {
        throw new AxiosError('Network Error', AxiosError.ERR_NETWORK);
      },
    ],
  ] as [string, () => FakeReply][])(
    'claims neither success nor failure after %s',
    async (_n, answer) => {
      const { server, user } = serve([signup('t1', 'Alpha')]);
      server.answer = answer;
      await user.click(await screen.findByRole('button', { name: 'Approve Alpha' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('may have been approved');
      expect(screen.queryByText(/is approved/)).toBeNull();
      expect(await screen.findByRole('button', { name: 'Approve Alpha' })).toBeEnabled();
    },
  );

  it('shows the earlier rejection of a signup that came back', async () => {
    serve([
      signup('t1', 'Alpha', {
        signup: {
          emailVerified: true,
          decidedAt: '2026-12-19T08:00:00.000Z',
          rejectionReason: 'Email not confirmed',
          owner: null,
        },
      }),
    ]);
    const region = within(await queue());
    expect(
      region.getByText(/before the owner confirmed their email. Reason: Email not confirmed/),
    ).toBeInTheDocument();
  });
});

describe('details drawer', () => {
  it.each([
    ['', false],
    [' without a details endpoint', true],
  ])('shows the new status after approving%s', async (_name, noDetails) => {
    const row = signup('t1', 'Alpha');
    if (noDetails) delete row.admins;
    const { server, user } = serve([row]);
    server.noDetails = noDetails;
    const drawer = await openDetails(user, 'Alpha');
    await user.click(drawer.getByRole('button', { name: 'Approve business' }));
    expect(await drawer.findByText(/Alpha is approved/)).toBeInTheDocument();
    expect(drawer.getByText('active')).toBeInTheDocument();
    expect(drawer.queryByRole('button', { name: 'Approve business' })).toBeNull();
    expect(drawer.getByRole('button', { name: 'Suspend business' })).toBeInTheDocument();
    expect(drawer.queryByRole('alert')).toBeNull();
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Approve Alpha' })).toBeNull();
    });
  });

  it("doesn't close mid-decision, and shows no message of another business", async () => {
    const { server, user } = serve([signup('t1', 'Alpha'), signup('t2', 'Beta')]);
    const { reply, release } = held();
    server.answer = reply;
    let drawer = await openDetails(user, 'Alpha');
    await user.dblClick(drawer.getByRole('button', { name: 'Approve business' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    release(fail(500, 'INTERNAL', 'Something broke'));
    expect(await drawer.findByRole('alert')).toHaveTextContent('Alpha: Something broke');
    expect(server.posts).toHaveLength(1);
    await user.click(drawer.getByRole('button', { name: /close/i }));
    drawer = await openDetails(user, 'Beta');
    expect(drawer.queryByRole('alert')).toBeNull();
  });
});

describe('business list', () => {
  const rejected = { status: 'rejected' as const };
  it('confirms approving a rejected business although it leaves the filtered list', async () => {
    const { server, user } = serve([signup('t1', 'Alpha', rejected)]);
    await user.click(await screen.findByRole('button', { name: 'Rejected' }));
    const [button] = await screen.findAllByRole('button', { name: 'Approve Alpha' });
    if (button) await user.click(button);
    expect(await screen.findByText(/Alpha is approved/)).toBeInTheDocument();
    expect(await screen.findByText('No businesses found')).toBeInTheDocument();
    expect(server.posts[0]?.body).toEqual({ expectedStatus: 'rejected' });
  });

  it("can't approve a rejected business whose owner never confirmed", async () => {
    serve([
      signup('t1', 'Alpha', {
        ...rejected,
        signup: { emailVerified: false, decidedAt: null, rejectionReason: null, owner: null },
      }),
    ]);
    for (const button of await screen.findAllByRole('button', { name: 'Approve Alpha' })) {
      expect(button).toBeDisabled();
    }
  });
});

describe('A newer decision', () => {
  it('replaces the queue’s “rejected” message when the business is approved from the drawer', async () => {
    const { user } = serve([signup('t1', 'Vista Homes')]);
    await user.click(await screen.findByRole('button', { name: 'Reject Vista Homes' }));
    const dialog = within(await screen.findByRole('alertdialog'));
    await user.click(dialog.getByRole('button', { name: 'Reject business' }));
    expect(await screen.findByText(/Vista Homes is rejected/)).toBeInTheDocument();

    const drawer = await openDetails(user, 'Vista Homes');
    await user.click(await drawer.findByRole('button', { name: /^Approve/ }));
    expect(await screen.findByText(/Vista Homes is approved/)).toBeInTheDocument();
    expect(screen.queryByText(/Vista Homes is rejected/)).not.toBeInTheDocument();
  });
});

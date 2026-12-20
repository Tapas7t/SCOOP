import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ok, renderPage } from '../../../test/renderPage';
import type { RecordedCall } from '../../../test/renderPage';
import { emptyTimeline, makeLead, paginated } from '../testData';
import { AdminLeadsPage } from './AdminLeadsPage';

const agent = {
  id: 'a1',
  name: 'Priya Agent',
  email: 'priya@acme-realty.example',
  phone: null,
  role: 'agent',
  status: 'active',
  availability: 'available',
  leadCap: null,
  openLeads: 4,
  createdAt: '2026-12-01T00:00:00.000Z',
};

describe('AdminLeadsPage', () => {
  it('filters and bulk-assigns selected leads', async () => {
    const { calls, user } = renderPage({
      ui: <AdminLeadsPage />,
      path: '/admin/leads',
      url: '/admin/leads',
      handler: (call) => {
        if (call.url === '/team') return paginated([agent]);
        if (call.url === '/leads/assign')
          return ok({ assigned: 2, unchanged: 0, notFound: 0, leftover: 0, perAgent: [] });
        return paginated([
          makeLead({
            assignedTo: null,
            assignee: null,
            flags: { overdue: false, stale: false, needsAssignment: true },
          }),
          makeLead({ id: 'lead2', name: 'Kabir Reddy' }),
        ]);
      },
    });

    const table = await screen.findByRole('table', { name: 'Leads' });
    expect(within(table).getByText('Kabir Reddy')).toBeInTheDocument();
    expect(within(table).getByRole('cell', { name: /Needs assignment/ })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Agent'), 'unassigned');
    await waitFor(() => {
      expect(calls.filter((c) => c.url === '/leads').at(-1)?.params).toMatchObject({
        assignedTo: 'unassigned',
        page: 1,
      });
    });

    await user.click(screen.getByLabelText('Select all on this page'));
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Assign selected to'), 'a1');
    await user.click(screen.getByRole('button', { name: 'Assign' }));

    await waitFor(() => {
      expect(calls.find((c) => c.url === '/leads/assign')?.body).toEqual({
        leadIds: ['lead1', 'lead2'],
        agentId: 'a1',
      });
    });
    expect(await screen.findByText('2 leads assigned to Priya Agent.')).toBeInTheDocument();
  });

  it('auto-assigns round-robin and reports NO_ELIGIBLE_AGENT', async () => {
    let attempt = 0;
    const { calls, user } = renderPage({
      ui: <AdminLeadsPage />,
      path: '/admin/leads',
      url: '/admin/leads',
      handler: (call) => {
        if (call.url === '/team') return paginated([agent]);
        if (call.url === '/leads/assign') {
          attempt += 1;
          if (attempt === 2) {
            return {
              status: 409,
              data: {
                success: false,
                error: {
                  code: 'NO_ELIGIBLE_AGENT',
                  message:
                    'No agent can take leads right now: everyone is away or at their lead cap.',
                },
              },
            };
          }
          return ok({
            assigned: 2,
            unchanged: 0,
            notFound: 0,
            leftover: 1,
            perAgent: [
              { agentId: 'a1', name: 'Priya Agent', count: 1 },
              { agentId: 'a2', name: 'Rahul Agent', count: 1 },
            ],
          });
        }
        return paginated([
          makeLead(),
          makeLead({ id: 'lead2', name: 'Kabir Reddy' }),
          makeLead({ id: 'lead3', name: 'Meera Iyer' }),
        ]);
      },
    });

    await screen.findByRole('table', { name: 'Leads' });
    await user.click(screen.getByLabelText('Select all on this page'));
    await user.selectOptions(screen.getByLabelText('Assign selected to'), 'auto');
    await user.click(screen.getByRole('button', { name: 'Assign' }));
    await waitFor(() => {
      expect(calls.find((c) => c.url === '/leads/assign')?.body).toMatchObject({ agentId: 'auto' });
    });
    expect(
      await screen.findByText(
        '2 leads shared round-robin (Priya Agent 1, Rahul Agent 1). 1 lead left as they were: every agent is away or at their cap.',
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByLabelText('Select all on this page'));
    await user.selectOptions(screen.getByLabelText('Assign selected to'), 'auto');
    await user.click(screen.getByRole('button', { name: 'Assign' }));
    expect(await screen.findByText(/No agent can take leads right now/)).toBeInTheDocument();
  });

  it('shows a link to the existing lead on DUPLICATE_LEAD', async () => {
    const { user } = renderPage({
      ui: <AdminLeadsPage />,
      path: '/admin/leads',
      url: '/admin/leads',
      handler: (call) => {
        if (call.method === 'POST') {
          return {
            status: 409,
            data: {
              success: false,
              error: {
                code: 'DUPLICATE_LEAD',
                message: 'dup',
                details: { existingLeadId: 'lead1' },
              },
            },
          };
        }
        if (call.url === '/leads/lead1') return ok(makeLead());
        if (call.url === '/leads/lead1/activities') return emptyTimeline;
        return paginated([]);
      },
    });
    await user.click(await screen.findByRole('button', { name: 'New lead' }));
    const dialog = await screen.findByRole('dialog', { name: 'New lead' });
    await user.type(screen.getByLabelText('Name'), 'Aarav Sharma');
    await user.type(screen.getByLabelText('Phone'), '98765 43210');
    await user.click(screen.getByRole('button', { name: 'Create lead' }));
    expect(
      await screen.findByText('A lead with this phone number or email already exists.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open it' }));
    expect(dialog).not.toBeInTheDocument();
    // The existing lead opens in the drawer on this page.
    expect(await screen.findByRole('dialog', { name: /Aarav Sharma/ })).toBeInTheDocument();
  });

  it("reads a report's owner-at-contact and owner-when-closed filters", async () => {
    const { calls } = renderPage({
      ui: <AdminLeadsPage />,
      path: '/admin/leads',
      url: '/admin/leads?contactOwner=a1&closedOwner=a1&status=won&from=2026-12-01&to=2026-12-15&dateField=closedAt',
      handler: (call) => {
        if (call.url === '/team') return paginated([agent]);
        return paginated([makeLead({ id: 'lead3', name: 'Meera Iyer', status: 'won' })]);
      },
    });
    await screen.findByRole('table', { name: 'Leads' });
    expect(calls.filter((c: RecordedCall) => c.url === '/leads').at(-1)?.params).toMatchObject({
      firstContactOwner: 'a1',
      closedOwner: 'a1',
      status: 'won',
    });
    const chips = screen.getByRole('list', { name: 'Active filters' });
    expect(
      await within(chips).findByText('Owner at first contact: Priya Agent'),
    ).toBeInTheDocument();
    expect(within(chips).getByText('Owner when closed: Priya Agent')).toBeInTheDocument();
  });

  it('reads every filter from the URL, shows chips and removes them', async () => {
    const { calls, user } = renderPage({
      ui: <AdminLeadsPage />,
      path: '/admin/leads',
      url: '/admin/leads?status=won&agent=a1&from=2026-12-01&to=2026-12-15&dateField=closedAt&search=Kabir&source=Website',
      handler: (call) => {
        if (call.url === '/team') return paginated([agent]);
        return paginated([makeLead({ id: 'lead2', name: 'Kabir Reddy', status: 'won' })]);
      },
    });
    await screen.findByRole('table', { name: 'Leads' });
    const lastList = () => calls.filter((c: RecordedCall) => c.url === '/leads').at(-1)?.params;
    expect(lastList()).toEqual({
      page: 1,
      limit: 25,
      sort: 'newest',
      status: 'won',
      assignedTo: 'a1',
      source: 'Website',
      search: 'Kabir',
      from: '2026-12-01',
      to: '2026-12-15',
      dateField: 'closedAt',
    });

    const chips = screen.getByRole('list', { name: 'Active filters' });
    expect(within(chips).getByText('Status: Won')).toBeInTheDocument();
    expect(await within(chips).findByText('Agent: Priya Agent')).toBeInTheDocument();
    expect(within(chips).getByText('Closed 1 Dec – 15 Dec 2026')).toBeInTheDocument();
    expect(within(chips).getByText('Source: Website')).toBeInTheDocument();
    expect(within(chips).getByText('Search: Kabir')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove filter: Status: Won' }));
    await waitFor(() => {
      expect(lastList()).not.toHaveProperty('status');
    });
    expect(lastList()).toMatchObject({ assignedTo: 'a1', from: '2026-12-01' });

    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    await waitFor(() => {
      expect(lastList()).toEqual({ page: 1, limit: 25, sort: 'newest' });
    });
    expect(screen.queryByRole('list', { name: 'Active filters' })).not.toBeInTheDocument();
  });

  it('reads the drill-down "reached" filter and sorts by a column', async () => {
    const { calls, user } = renderPage({
      ui: <AdminLeadsPage />,
      path: '/admin/leads',
      url: '/admin/leads?reached=qualified&from=2026-12-01&to=2026-12-15&dateField=createdAt',
      handler: (call) => (call.url === '/team' ? paginated([agent]) : paginated([makeLead()])),
    });
    await screen.findByRole('table', { name: 'Leads' });
    expect(screen.getByText('Reached Qualified')).toBeInTheDocument();
    expect(screen.getByText('Created 1 Dec – 15 Dec 2026')).toBeInTheDocument();
    const lastList = () => calls.filter((c: RecordedCall) => c.url === '/leads').at(-1)?.params;
    expect(lastList()).toMatchObject({ reached: 'qualified', dateField: 'createdAt' });

    const header = screen.getByRole('columnheader', { name: /Last activity/ });
    expect(header).toHaveAttribute('aria-sort', 'none');
    await user.click(within(header).getByRole('button'));
    await waitFor(() => {
      expect(lastList()).toMatchObject({ sort: 'recentActivity' });
    });
    expect(screen.getByRole('columnheader', { name: /Last activity/ })).toHaveAttribute(
      'aria-sort',
      'descending',
    );
    await user.click(
      within(screen.getByRole('columnheader', { name: /Last activity/ })).getByRole('button'),
    );
    await waitFor(() => {
      expect(lastList()).toMatchObject({ sort: 'leastRecentActivity' });
    });
  });

  it('opens the lead drawer from ?lead= (deep link) and closes it', async () => {
    const { calls, user } = renderPage({
      ui: <AdminLeadsPage />,
      path: '/admin/leads',
      url: '/admin/leads?status=new&lead=lead1',
      handler: (call) => {
        if (call.url === '/team') return paginated([agent]);
        if (call.url === '/leads/lead1') return ok(makeLead());
        if (call.url === '/leads/lead1/activities') return emptyTimeline;
        if (call.url === '/follow-ups') return paginated([]);
        return paginated([makeLead(), makeLead({ id: 'lead2', name: 'Kabir Reddy' })]);
      },
    });
    const drawer = await screen.findByRole('dialog', { name: /Aarav Sharma/ });
    expect(calls.some((c) => c.url === '/leads/lead1')).toBe(true);
    expect(await within(drawer).findByRole('link', { name: 'Call' })).toHaveAttribute(
      'href',
      'tel:+919876543210',
    );
    expect(within(drawer).getByText('Assigned agent')).toBeInTheDocument();
    expect(within(drawer).getByLabelText('Reassign to')).toBeInTheDocument();

    await user.click(within(drawer).getByRole('button', { name: 'Close lead details' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Clicking a lead in the table opens it again, keeping the filters in the link.
    const table = screen.getByRole('table', { name: 'Leads' });
    expect(within(table).getByRole('link', { name: 'Kabir Reddy' })).toHaveAttribute(
      'href',
      '/admin/leads?status=new&lead=lead2',
    );
    await user.click(within(table).getByRole('link', { name: 'Aarav Sharma' }));
    expect(await screen.findByRole('dialog', { name: /Aarav Sharma/ })).toBeInTheDocument();
  });

  it('shows the latest note, highlights recent ones, and lists them in Recent notes', async () => {
    const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
    const lastWeek = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const priya = { id: 'a1', name: 'Priya Agent' };
    const fresh = makeLead({
      lastNote: { text: 'Wants a site visit on Sunday', by: priya, at: hourAgo },
    });
    const old = makeLead({
      id: 'lead2',
      name: 'Kabir Reddy',
      lastNote: { text: 'Asked for brochure', by: priya, at: lastWeek },
    });
    const { calls, user } = renderPage({
      ui: <AdminLeadsPage />,
      path: '/admin/leads',
      url: '/admin/leads',
      handler: (call) => {
        if (call.url === '/team') return paginated([agent]);
        if (call.url === '/leads/lead1') return ok(fresh);
        if (call.url === '/leads/lead1/activities') return emptyTimeline;
        if (call.url === '/follow-ups') return paginated([]);
        return paginated([fresh, old]);
      },
    });

    const table = await screen.findByRole('table', { name: 'Leads' });
    // The list shows a compact button, not the note itself.
    expect(within(table).queryByText('Wants a site visit on Sunday')).not.toBeInTheDocument();
    const freshButton = within(table).getByRole('button', { name: /^New note by Priya Agent/ });
    expect(freshButton).toHaveTextContent('New note');
    expect(within(table).getByRole('button', { name: /^Note by Priya Agent/ })).toHaveTextContent(
      /^Note$/,
    );
    // Clicking shows the note in a popover; Escape closes it.
    await user.click(freshButton);
    const pop = screen.getByRole('dialog', { name: 'Latest note by Priya Agent' });
    expect(within(pop).getByText('Wants a site visit on Sunday')).toBeInTheDocument();
    expect(within(pop).getByRole('link', { name: 'Open lead and all notes' })).toHaveAttribute(
      'href',
      '/admin/leads?lead=lead1',
    );
    await user.keyboard('{Escape}');
    expect(
      screen.queryByRole('dialog', { name: 'Latest note by Priya Agent' }),
    ).not.toBeInTheDocument();
    expect(freshButton).toHaveFocus();

    // The popover's link opens the lead.
    await user.click(freshButton);
    await user.click(screen.getByRole('link', { name: 'Open lead and all notes' }));

    // The drawer pins the latest note for the admin.
    const drawer = await screen.findByRole('dialog', { name: /Aarav Sharma/ });
    expect(await within(drawer).findByRole('heading', { name: 'Latest note' })).toBeInTheDocument();
    expect(within(drawer).getAllByText('Wants a site visit on Sunday').length).toBeGreaterThan(0);
    await user.click(within(drawer).getByRole('button', { name: 'Close lead details' }));

    await user.click(screen.getByRole('tab', { name: 'Recent notes' }));
    await waitFor(() => {
      expect(calls.filter((c) => c.url === '/leads').at(-1)?.params).toMatchObject({
        recentNote: 'true',
        sort: 'latestNote',
      });
    });
    expect(screen.getByText('Notes in the last 24 hours')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'All leads' }));
    await waitFor(() => {
      const params = calls.filter((c) => c.url === '/leads').at(-1)?.params ?? {};
      expect(params).not.toHaveProperty('recentNote');
      expect(params).toMatchObject({ sort: 'newest' });
    });
  });

  it('opens the date calendar when any part of the date field is clicked', async () => {
    const { user } = renderPage({
      ui: <AdminLeadsPage />,
      path: '/admin/leads',
      url: '/admin/leads',
      handler: (call) => (call.url === '/team' ? paginated([agent]) : paginated([makeLead()])),
    });
    await screen.findByRole('table', { name: 'Leads' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(screen.getByText('Any date'));
    expect(screen.getByRole('dialog', { name: 'Date: pick dates' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('switches quick views (Overdue, Stale) and exports the filtered leads as CSV', async () => {
    const createUrl = vi.fn(() => 'blob:csv');
    const revokeUrl = vi.fn();
    Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: revokeUrl });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    let exports = 0;
    const { calls, user } = renderPage({
      ui: <AdminLeadsPage />,
      path: '/admin/leads',
      url: '/admin/leads?source=Website',
      handler: (call) => {
        if (call.url === '/team') return paginated([agent]);
        if (call.url === '/leads/export') {
          exports += 1;
          return exports === 1
            ? {
                status: 200,
                data: 'Name\r\nAarav\r\n',
                headers: {
                  'content-disposition': 'attachment; filename="scoop-leads-2026-12-18.csv"',
                },
              }
            : {
                status: 429,
                data: JSON.stringify({
                  success: false,
                  error: { code: 'RATE_LIMIT_EXCEEDED', message: 'Too many exports this hour.' },
                }),
              };
        }
        return paginated([makeLead()]);
      },
    });
    await screen.findAllByText('Aarav Sharma');

    await user.click(screen.getByRole('tab', { name: 'Overdue' }));
    await waitFor(() => {
      expect(calls.at(-1)?.params).toMatchObject({ flags: 'overdue', source: 'Website' });
    });
    expect(screen.getByText(/Select leads to reassign them/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Stale' }));
    await waitFor(() => {
      expect(calls.at(-1)?.params).toMatchObject({ flags: 'stale' });
    });

    await user.click(screen.getByRole('button', { name: /Export CSV/ }));
    await waitFor(() => {
      expect(click).toHaveBeenCalledTimes(1);
    });
    const exportCall = calls.find((c) => c.url === '/leads/export');
    expect(exportCall?.params).toEqual({ sort: 'newest', source: 'Website', flags: 'stale' });
    expect(createUrl).toHaveBeenCalledTimes(1);

    // The hourly limit's message reaches the admin.
    await user.click(screen.getByRole('button', { name: /Export CSV/ }));
    expect(await screen.findByText('Too many exports this hour.')).toBeInTheDocument();
    click.mockRestore();
  });
});

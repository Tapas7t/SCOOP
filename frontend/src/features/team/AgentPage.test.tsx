import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ok, renderPage } from '../../test/renderPage';
import type { ReportSummary } from '../dashboard/api';
import { makeLead, paginated } from '../leads/testData';
import { AgentPage } from './AgentPage';

const A1 = '6b224a795e7503381ef573e7';

const member = {
  id: A1,
  name: 'Priya Nair',
  email: 'priya@acme-realty.example',
  phone: '+919876500001',
  role: 'agent',
  status: 'active',
  availability: 'away',
  leadCap: 8,
  openLeads: 6,
  createdAt: '2026-11-01T00:00:00.000Z',
};

const report: ReportSummary = {
  range: { from: '2026-12-01', to: '2026-12-15', timezone: 'Asia/Kolkata' },
  totals: { leads: 12, open: 6, won: 3, lost: 3, wonValue: 300_000_00, conversion: 25 },
  byStatus: { new: 2, contacted: 2, qualified: 2, won: 3, lost: 3 },
  funnel: [
    { stage: 'new', count: 12 },
    { stage: 'contacted', count: 10 },
    { stage: 'qualified', count: 6 },
    { stage: 'won', count: 3 },
  ],
  bySource: [],
  byLostReason: [],
  attention: { overdue: 0, stale: 0, needsAssignment: 0 },
  agents: [],
};

function renderAgent(handlerOverride?: (url: string) => ReturnType<typeof ok> | undefined) {
  return renderPage({
    ui: <AgentPage />,
    path: '/admin/team/:id',
    url: `/admin/team/${A1}?from=2026-12-01&to=2026-12-15`,
    handler: (call) => {
      const override = handlerOverride?.(call.url);
      if (override) return override;
      if (call.url === `/team/${A1}`) return ok(member);
      if (call.url === `/team/${A1}/activity`)
        return ok([
          {
            id: 'act1',
            type: 'call',
            payload: { outcome: 'interested' },
            lead: { id: 'lead1', name: 'Aarav Sharma', deleted: false },
            createdAt: '2026-12-14T10:00:00.000Z',
          },
        ]);
      if (call.url === '/reports/summary') return ok(report);
      if (call.url === '/settings') return ok({ openLeadCap: 5 });
      return paginated([makeLead({ assignee: { id: A1, name: 'Priya Nair' } })]);
    },
  });
}

describe('AgentPage', () => {
  it('shows the header, their numbers for the range, their leads and recent activity', async () => {
    const { calls } = renderAgent();
    expect(
      await screen.findByRole('heading', { name: 'Priya Nair', level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByText('Away')).toBeInTheDocument();
    expect(screen.getByText('own cap')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Deactivate' })).toBeInTheDocument();

    // Stats are the dashboard's, filtered to this agent, and drill down with this agent.
    const summary = await screen.findByRole('region', { name: 'Summary' });
    expect(calls.find((c) => c.url === '/reports/summary')?.params).toEqual({
      from: '2026-12-01',
      to: '2026-12-15',
      agentId: A1,
    });
    const won = within(summary).getByRole('link', { name: 'Won: 3. Show these leads' });
    const params = new URLSearchParams(won.getAttribute('href')?.split('?')[1]);
    // Won in the range counts by whose lead it was when it closed.
    expect(Object.fromEntries(params)).toEqual({
      status: 'won',
      closedOwner: A1,
      from: '2026-12-01',
      to: '2026-12-15',
      dateField: 'closedAt',
    });

    // Their leads: the shared table, pre-filtered to them.
    const table = await screen.findByRole('table', { name: 'Leads' });
    expect(within(table).getByRole('link', { name: 'Aarav Sharma' })).toBeInTheDocument();
    expect(calls.find((c) => c.url === '/leads')?.params).toMatchObject({ assignedTo: A1 });
    expect(screen.getByRole('link', { name: 'Open in Leads' })).toHaveAttribute(
      'href',
      `/admin/leads?agent=${A1}`,
    );

    expect(await screen.findByText('Priya Nair called: Interested')).toBeInTheDocument();
  });

  it('says so for an id that is not a team member', () => {
    renderPage({
      ui: <AgentPage />,
      path: '/admin/team/:id',
      url: '/admin/team/not-an-id',
      handler: () => ok(null),
    });
    expect(screen.getByRole('alert')).toHaveTextContent("This person isn't on your team.");
  });

  it('says so when the person is not on the team', async () => {
    renderAgent((url) =>
      url === `/team/${A1}`
        ? { status: 404, data: { success: false, error: { code: 'NOT_FOUND', message: 'nf' } } }
        : undefined,
    );
    expect(await screen.findByText("This person isn't on your team.")).toBeInTheDocument();
  });
});

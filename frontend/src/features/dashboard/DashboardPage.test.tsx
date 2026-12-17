import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ok, renderPage } from '../../test/renderPage';
import type { ReportSummary } from './api';
import { DashboardPage } from './DashboardPage';
import { presetRange } from './range';

const report: ReportSummary = {
  range: { from: '2026-11-18', to: '2026-12-17', timezone: 'Asia/Kolkata' },
  totals: { leads: 30, open: 20, won: 4, lost: 6, wonValue: 1_250_000_00, conversion: 13.3 },
  byStatus: { new: 8, contacted: 7, qualified: 5, won: 4, lost: 6 },
  funnel: [
    { stage: 'new', count: 30 },
    { stage: 'contacted', count: 20 },
    { stage: 'qualified', count: 10 },
    { stage: 'won', count: 4 },
  ],
  agents: [
    {
      agentId: 'a1',
      name: 'Priya Nair',
      status: 'active',
      assigned: 15,
      contacted: 12,
      won: 3,
      lost: 2,
      conversion: 20,
    },
    {
      agentId: 'a2',
      name: 'Imran Shaikh',
      status: 'deactivated',
      assigned: 10,
      contacted: 8,
      won: 1,
      lost: 4,
      conversion: 10,
    },
    {
      agentId: null,
      name: 'Unassigned',
      status: null,
      assigned: 5,
      contacted: 0,
      won: 0,
      lost: 0,
      conversion: 0,
    },
  ],
};

function renderDashboard(url = '/admin') {
  return renderPage({
    ui: <DashboardPage />,
    path: '/admin',
    url,
    handler: () => ok(report),
  });
}

describe('DashboardPage', () => {
  it('shows cards, the funnel and the agent table for the last 30 days', async () => {
    const { calls } = renderDashboard();
    expect(await screen.findByText('Won value')).toBeInTheDocument();
    expect(calls[0]).toMatchObject({ url: '/reports/summary', params: presetRange('30d') });

    expect(screen.getByText('20 still open')).toBeInTheDocument();
    expect(screen.getByText('13.3% conversion')).toBeInTheDocument();
    expect(screen.getByText('₹12,50,000')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Last 30 days' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    const funnel = screen.getByRole('table', { name: 'Funnel' });
    const qualified = within(funnel).getByRole('rowheader', { name: 'Qualified' }).closest('tr');
    expect(qualified).toHaveTextContent('Qualified1033%50%');

    const agents = screen.getAllByRole('table').find((t) => within(t).queryByText('Priya Nair'));
    expect(agents).toBeDefined();
    const priya = within(agents ?? document.body)
      .getByRole('rowheader', { name: 'Priya Nair' })
      .closest('tr');
    expect(priya).toHaveTextContent('Priya Nair15123220%');
    expect(within(agents ?? document.body).getByText('Deactivated')).toBeInTheDocument();
    expect(
      within(agents ?? document.body).getByRole('link', { name: 'Unassigned' }),
    ).toHaveAttribute('href', '/admin/leads?assignedTo=unassigned');
  });

  it('lists agents as cards for phones', async () => {
    renderDashboard();
    const list = await screen.findByRole('list', { name: 'Agents' });
    const priya = within(list).getByText('Priya Nair').closest('li');
    expect(priya).toHaveTextContent('20% conversion');
    expect(priya).toHaveTextContent('15 assigned · 12 contacted · 3 won · 2 lost');
  });

  it('switches presets and applies a custom range', async () => {
    const { calls, user } = renderDashboard();
    await screen.findByText('Won value');

    await user.click(screen.getByRole('button', { name: 'Last 7 days' }));
    await waitFor(() => {
      expect(calls.at(-1)?.params).toEqual(presetRange('7d'));
    });

    await user.click(screen.getByRole('button', { name: 'Custom' }));
    const from = screen.getByLabelText('From');
    const to = screen.getByLabelText('To');
    await user.clear(from);
    await user.type(from, '2026-12-10');
    await user.clear(to);
    await user.type(to, '2026-12-01');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.getByRole('alert')).toHaveTextContent('on or before the end date');

    await user.clear(to);
    await user.type(to, '2026-12-15');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => {
      expect(calls.at(-1)?.params).toEqual({ from: '2026-12-10', to: '2026-12-15' });
    });
    expect(screen.getByRole('button', { name: 'Custom' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('reads the range from the URL', async () => {
    const { calls } = renderDashboard('/admin?from=2026-12-01&to=2026-12-05');
    await screen.findByText('Won value');
    expect(calls[0]?.params).toEqual({ from: '2026-12-01', to: '2026-12-05' });
    expect(screen.getByText(/1 Dec 2026 – 5 Dec 2026/)).toBeInTheDocument();
  });
});

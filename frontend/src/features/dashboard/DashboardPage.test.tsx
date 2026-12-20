import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { dateKey, presetRange } from '../../lib/dateRange';
import { ok, renderPage } from '../../test/renderPage';
import type { ReportSummary } from './api';
import { DashboardPage } from './DashboardPage';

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
  bySource: [
    { source: 'Website', leads: 18, won: 3 },
    { source: null, leads: 12, won: 1 },
  ],
  byLostReason: [
    { reason: 'Price', count: 4 },
    { reason: null, count: 2 },
  ],
  attention: { overdue: 0, stale: 0, needsAssignment: 0 },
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
      medianFirstContactMs: 5_400_000,
      overdue: 2,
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
      medianFirstContactMs: null,
      overdue: 0,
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
      medianFirstContactMs: null,
      overdue: 0,
    },
  ],
};

const RANGE = { from: '2026-12-01', to: '2026-12-15' };
const URL_RANGE = `/admin?from=${RANGE.from}&to=${RANGE.to}`;
/** A link's path and filters, independent of parameter order. */
const norm = (href: string | null) => {
  const [path = '', query = ''] = (href ?? '').split('?');
  const p = new URLSearchParams(query);
  p.sort();
  return `${path}?${p.toString()}`;
};
/** The Leads-page URL a number should open. */
const leads = (filters: Record<string, string>, dateField = 'createdAt') =>
  norm(`/admin/leads?${new URLSearchParams({ ...filters, ...RANGE, dateField }).toString()}`);
/** Won / Lost in the period count by the closing date. */
const closed = (filters: Record<string, string>) => leads(filters, 'closedAt');

const dayLabel = new Intl.DateTimeFormat('en-IN', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const dayName = (key: string) => dayLabel.format(new Date(`${key}T00:00:00`));

function renderDashboard(url = '/admin') {
  return renderPage({
    ui: <DashboardPage />,
    path: '/admin',
    url,
    handler: () => ok(report),
  });
}

describe('DashboardPage', () => {
  it('shows one summary strip, the pipeline and the agents for the last 30 days', async () => {
    const { calls } = renderDashboard();
    const summary = await screen.findByRole('region', { name: 'Summary' });
    expect(calls[0]).toMatchObject({ url: '/reports/summary', params: presetRange('30d') });

    expect(within(summary).getByRole('link', { name: 'Open: 20. Show these leads' })).toBeVisible();
    expect(
      within(summary).getByRole('link', { name: 'Conversion: 13.3%. Show these leads' }),
    ).toBeVisible();
    // Figures count up once on screen; in tests (reduced motion) they jump to the final value.
    expect(await within(summary).findByText('₹12,50,000')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Last 30 days' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    const funnel = screen.getByRole('list', { name: 'Funnel' });
    const qualified = within(funnel).getByText('Qualified').closest('li');
    expect(qualified).toHaveTextContent('Qualified1050% of the step before');
    expect(screen.getByRole('list', { name: 'By status now' })).toHaveTextContent('Lost6');

    const agents = screen.getByRole('table', { name: 'Agents' });
    const priya = within(agents)
      .getByRole('rowheader', { name: /Priya Nair/ })
      .closest('tr');
    expect(priya).toHaveTextContent('Priya Nair15123220%');
    expect(within(agents).getByText('Deactivated')).toBeInTheDocument();
    expect(within(agents).getByRole('link', { name: 'Priya Nair' })).toHaveAttribute(
      'href',
      '/admin/team/a1',
    );
  });

  it('links every number to the matching Leads filters', async () => {
    renderDashboard(URL_RANGE);
    const summary = await screen.findByRole('region', { name: 'Summary' });
    const href = (name: string, within_: HTMLElement = document.body) =>
      norm(within(within_).getByRole('link', { name }).getAttribute('href'));

    // Summary strip
    expect(href('Leads: 30. Show these leads', summary)).toBe(leads({}));
    expect(href('Open: 20. Show these leads', summary)).toBe(
      leads({ status: 'new,contacted,qualified' }),
    );
    expect(href('Won: 4. Show these leads', summary)).toBe(closed({ status: 'won' }));
    expect(href('Lost: 6. Show these leads', summary)).toBe(closed({ status: 'lost' }));

    // Pipeline: stages reached, and where they are now
    expect(href('New: 30 leads. Show them')).toBe(leads({}));
    expect(href('Contacted: 20 leads. Show them')).toBe(leads({ reached: 'contacted' }));
    expect(href('Qualified: 10 leads. Show them')).toBe(leads({ reached: 'qualified' }));
    expect(href('Won: 4 leads. Show them')).toBe(leads({ status: 'won' }));
    expect(href('Qualified now: 5. Show them')).toBe(leads({ status: 'qualified' }));

    // Agents table: every number, per agent (and the unassigned pool), each by its own
    // attribution: assigned by current owner, contacted by the owner at the first contact,
    // Won / Lost by the owner when the lead closed (same as the numbers after a reassignment).
    const agents = screen.getByRole('table', { name: 'Agents' });
    expect(href('Priya Nair: 15 assigned', agents)).toBe(leads({ agent: 'a1' }));
    expect(href('Priya Nair: 12 contacted', agents)).toBe(
      leads({ contactOwner: 'a1', reached: 'contacted' }),
    );
    expect(href('Priya Nair: 3 won', agents)).toBe(closed({ closedOwner: 'a1', status: 'won' }));
    expect(href('Priya Nair: 2 lost', agents)).toBe(closed({ closedOwner: 'a1', status: 'lost' }));
    expect(href('Unassigned: 5 assigned', agents)).toBe(leads({ agent: 'unassigned' }));
    expect(href('Priya Nair: 2 overdue now. Show these leads', agents)).toBe(
      norm('/admin/leads?agent=a1&flags=overdue'),
    );

    expect(
      within(agents).getByLabelText('Priya Nair: median first contact 1 h 30 min'),
    ).toBeVisible();

    // Breakdowns: sources by creation date, lost reasons by closing date; "(none)" = not recorded.
    const sources = screen.getByRole('list', { name: 'Lead sources' });
    expect(href('Website: 18, · 3 won. Show these leads', sources)).toBe(
      leads({ source: 'Website' }),
    );
    expect(href('No source: 12, · 1 won. Show these leads', sources)).toBe(
      leads({ source: '(none)' }),
    );
    const reasons = screen.getByRole('list', { name: 'Lost reasons' });
    expect(href('Price: 4. Show these leads', reasons)).toBe(
      closed({ status: 'lost', lostReason: 'Price' }),
    );
    expect(href('No reason given: 2. Show these leads', reasons)).toBe(
      closed({ status: 'lost', lostReason: '(none)' }),
    );
  });

  it('lists agents as cards for phones', async () => {
    renderDashboard();
    const list = await screen.findByRole('list', { name: 'Agents' });
    const priya = within(list).getByText('Priya Nair').closest('li');
    expect(priya).toHaveTextContent('20%');
    expect(priya).toHaveTextContent('15assigned12contacted3won2lost');
  });

  it('switches presets', async () => {
    const { calls, user } = renderDashboard();
    await screen.findByRole('region', { name: 'Summary' });
    await user.click(screen.getByRole('button', { name: 'Last 7 days' }));
    await waitFor(() => {
      expect(calls.at(-1)?.params).toEqual(presetRange('7d'));
    });
    expect(screen.getByRole('button', { name: 'Last 7 days' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('opens the calendar from the whole date field and applies a custom range', async () => {
    const { calls, user } = renderDashboard();
    await screen.findByRole('region', { name: 'Summary' });

    // Click the label text inside the field, not an icon: the whole field is the button.
    const field = screen.getByRole('button', { name: /Custom date range/ });
    await user.click(within(field).getByText('Custom'));
    const dialog = screen.getByRole('dialog', { name: 'Custom date range: pick dates' });

    // It starts on the current range; pick two days last month (always in the past).
    const now = new Date();
    const from = dateKey(new Date(now.getFullYear(), now.getMonth() - 1, 3));
    const to = dateKey(new Date(now.getFullYear(), now.getMonth() - 1, 9));
    await user.click(within(dialog).getByRole('button', { name: dayName(to) }));
    await user.click(within(dialog).getByRole('button', { name: dayName(from) }));
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }));

    await waitFor(() => {
      expect(calls.at(-1)?.params).toEqual({ from, to });
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Custom date range/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('reads the range from the URL', async () => {
    const { calls } = renderDashboard('/admin?from=2026-12-01&to=2026-12-05');
    await screen.findByRole('region', { name: 'Summary' });
    expect(calls[0]?.params).toEqual({ from: '2026-12-01', to: '2026-12-05' });
    expect(screen.getByText(/1 Dec 2026 – 5 Dec 2026/)).toBeInTheDocument();
  });

  it('shows an error with a retry when the report fails', async () => {
    renderPage({
      ui: <DashboardPage />,
      path: '/admin',
      url: '/admin',
      handler: () => ({
        status: 500,
        data: { success: false, error: { code: 'INTERNAL', message: 'Boom' } },
      }),
    });
    expect(await screen.findByRole('alert')).toHaveTextContent("This didn't load");
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('Needs attention', () => {
  it('shows live overdue / stale counts linking to the filtered leads', async () => {
    renderPage({
      ui: <DashboardPage />,
      path: '/admin',
      url: URL_RANGE,
      handler: () => ok({ ...report, attention: { overdue: 3, stale: 1, needsAssignment: 0 } }),
    });
    const panel = (await screen.findByRole('heading', { name: 'Needs attention' })).closest(
      'section',
    );
    if (!panel) throw new Error('no panel');
    expect(
      within(panel).getByRole('link', { name: '3 overdue: show these leads' }),
    ).toHaveAttribute('href', '/admin/leads?flags=overdue');
    expect(within(panel).getByRole('link', { name: '1 stale: show these leads' })).toHaveAttribute(
      'href',
      '/admin/leads?flags=stale',
    );
  });

  it('says so when nothing needs attention', async () => {
    renderPage({
      ui: <DashboardPage />,
      path: '/admin',
      url: URL_RANGE,
      handler: () => ok(report),
    });
    expect(await screen.findByText(/All caught up/)).toBeInTheDocument();
  });
});

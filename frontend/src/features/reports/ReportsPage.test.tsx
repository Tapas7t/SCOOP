import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/ui/Toast';
import { ok, renderPage } from '../../test/renderPage';
import type { PeriodDetail } from './api';
import { ReportsPage } from './ReportsPage';

const sampleDetail: PeriodDetail = {
  timezone: 'Asia/Kolkata',
  asOf: '2026-12-20T15:00:00.000Z',
  boundaryNote: "Period boundaries use the business's current time zone.",
  currency: { code: 'INR', minorUnits: 2 },
  dealValue: { enabled: true, label: 'Deal value' },
  period: '2026-12',
  granularity: 'month',
  partial: true,
  start: '2026-11-30T18:30:00.000Z',
  end: '2026-12-31T18:29:59.999Z',
  filters: { agentId: null },
  totals: {
    cohort: { leadsCreated: 42, contacted: 32, qualified: 18, wonNow: 10, conversion: 23.8 },
    outcomes: { won: 10, lost: 7, wonValue: 850_000_00 },
    contactWork: { firstContactsMade: 30, callsLogged: 55, messagesLogged: 20 },
    firstContact: { owned: 28, medianResponseMs: 3_600_000, responseNotMeasured: 2 },
    firstContactSla: { met: 21, missed: 7, rate: 75, notApplicable: 0, notRecorded: 2 },
    assignments: { received: 40 },
  },
  funnel: [
    { stage: 'new', count: 42 },
    { stage: 'contacted', count: 32 },
    { stage: 'qualified', count: 18 },
    { stage: 'won', count: 10 },
  ],
  byStatus: { new: 10, contacted: 9, qualified: 6, won: 10, lost: 7 },
  sources: [
    {
      source: 'facebook',
      label: 'Facebook',
      leadsCreated: 25,
      wonNow: 7,
      conversion: 28,
      won: 7,
      lost: 3,
      wonValue: 550_000_00,
      firstContactsOwned: 20,
      slaMet: 16,
      slaMissed: 4,
      slaRate: 80,
    },
    {
      source: null,
      label: '(none)',
      leadsCreated: 17,
      wonNow: 3,
      conversion: 17.6,
      won: 3,
      lost: 4,
      wonValue: 300_000_00,
      firstContactsOwned: 8,
      slaMet: 5,
      slaMissed: 3,
      slaRate: 62.5,
    },
  ],
  lostReasons: [
    { reason: 'Budget', count: 5 },
    { reason: null, count: 2 },
  ],
  now: { asOf: '2026-12-20T15:00:00.000Z', overdue: 3, stale: 2, needsAssignment: 1 },
  agents: [
    {
      agentId: 'a1',
      name: 'Rahul Verma',
      status: 'active',
      cohort: { leadsCreated: 24, contacted: 20, qualified: 11, wonNow: 7, conversion: 29.2 },
      outcomes: { won: 7, lost: 3, wonValue: 550_000_00 },
      contactWork: { firstContactsMade: 19, callsLogged: 35, messagesLogged: 12 },
      firstContact: { owned: 18, medianResponseMs: 3_600_000, responseNotMeasured: 1 },
      firstContactSla: { met: 14, missed: 4, rate: 77.8, notApplicable: 0, notRecorded: 1 },
      assignments: { received: 22 },
      openNow: 14,
      overdueNow: 1,
    },
    {
      agentId: 'a2',
      name: 'Priya Nair',
      status: 'active',
      cohort: { leadsCreated: 18, contacted: 12, qualified: 7, wonNow: 3, conversion: 16.7 },
      outcomes: { won: 3, lost: 4, wonValue: 300_000_00 },
      contactWork: { firstContactsMade: 11, callsLogged: 20, messagesLogged: 8 },
      firstContact: { owned: 10, medianResponseMs: 7_200_000, responseNotMeasured: 1 },
      firstContactSla: { met: 7, missed: 3, rate: 70, notApplicable: 0, notRecorded: 1 },
      assignments: { received: 18 },
      openNow: 11,
      overdueNow: 2,
    },
  ],
};

const emptyDetail: PeriodDetail = {
  ...sampleDetail,
  period: '2025-01',
  partial: false,
  totals: {
    cohort: { leadsCreated: 0, contacted: 0, qualified: 0, wonNow: 0, conversion: null },
    outcomes: { won: 0, lost: 0, wonValue: 0 },
    contactWork: { firstContactsMade: 0, callsLogged: 0, messagesLogged: 0 },
    firstContact: { owned: 0, medianResponseMs: null, responseNotMeasured: 0 },
    firstContactSla: { met: 0, missed: 0, rate: null, notApplicable: 0, notRecorded: 0 },
    assignments: { received: 0 },
  },
  funnel: [
    { stage: 'new', count: 0 },
    { stage: 'contacted', count: 0 },
    { stage: 'qualified', count: 0 },
    { stage: 'won', count: 0 },
  ],
  byStatus: { new: 0, contacted: 0, qualified: 0, won: 0, lost: 0 },
  agents: [],
  sources: [],
  lostReasons: [],
  now: { asOf: '2026-12-20T15:00:00.000Z', overdue: 0, stale: 0, needsAssignment: 0 },
};

describe('ReportsPage', () => {
  it('renders /reports/period-detail with normalized sources, attribution drill-downs, SLA vs live queue, and legacy note', async () => {
    const { calls } = renderPage({
      ui: <ReportsPage />,
      path: '/admin/reports',
      url: '/admin/reports?mode=monthly&year=2026&month=12',
      handler: (call) => {
        if (call.url === '/reports/period-detail') return ok(sampleDetail);
        if (call.url === '/reports/trends') return { status: 404, data: {} };
        return ok({});
      },
    });

    // Loading skeleton appears first, then period-detail data renders
    expect(screen.getByText('Loading the numbers')).toBeInTheDocument();
    expect((await screen.findAllByText('Rahul Verma')).length).toBeGreaterThan(0);

    expect(calls).toContainEqual(
      expect.objectContaining({
        method: 'GET',
        url: '/reports/period-detail',
        params: { period: '2026-12' },
      }),
    );

    expect(screen.getAllByText(/December 2026/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Partial period/)).toBeInTheDocument();

    // Normalized mixed-case source label (Facebook) and drill-down link
    const sourceTable = screen.getByRole('table', { name: 'Lead source performance' });
    expect(within(sourceTable).getByRole('link', { name: 'Facebook' })).toHaveAttribute(
      'href',
      expect.stringContaining('/admin/leads?source=facebook'),
    );
    expect(within(sourceTable).getByText('80%')).toBeInTheDocument();

    // Agent attribution drill-down links (contactOwner for contacted, closedOwner for won/lost)
    const agentsTable = screen.getByRole('table', { name: 'Agent performance' });
    const rahulRow = within(agentsTable).getByRole('row', { name: /Rahul Verma/ });
    expect(within(rahulRow).getByRole('link', { name: '24' })).toHaveAttribute(
      'href',
      expect.stringContaining('agent=a1'),
    );
    expect(within(rahulRow).getByRole('link', { name: '20' })).toHaveAttribute(
      'href',
      expect.stringContaining('contactOwner=a1'),
    );
    expect(within(rahulRow).getByRole('link', { name: '7' })).toHaveAttribute(
      'href',
      expect.stringContaining('closedOwner=a1'),
    );

    // Historical SLA vs Live operational queue separation & legacy excluded count
    expect(screen.getByRole('heading', { name: 'First-Contact & Live Queue' })).toBeInTheDocument();
    expect(screen.getByText(/Historical first-contact SLA \(December 2026\)/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Live operational status \(right now, all open leads\)/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Legacy records without recorded response\/SLA timing/i),
    ).toBeInTheDocument();
  });

  it('switches to Yearly mode with agent filter, renders trend chart + table toggle, and exports Blob CSV with BOM', async () => {
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:scoop-report');
    const revokeObjectUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    const { calls, user } = renderPage({
      ui: <ReportsPage />,
      path: '/admin/reports',
      url: '/admin/reports?mode=monthly&year=2026&month=12',
      handler: (call) => {
        if (call.url === '/reports/period-detail') return ok(sampleDetail);
        if (call.url === '/reports/trends') {
          return ok({
            granularity: 'month',
            buckets: [
              { key: '2026-01', label: 'Jan', leads: 15, contacted: 12, won: 4, lost: 2 },
              { key: '2026-02', label: 'Feb', leads: 27, contacted: 20, won: 6, lost: 5 },
            ],
          });
        }
        if (call.url === '/reports/export.csv') {
          return {
            status: 200,
            headers: {
              'content-disposition': 'attachment; filename="scoop-report-periods-2026_2026.csv"',
            },
            data: new Blob(['\uFEFFPeriod,Leads,Source\r\n2026,42,Café\r\n'], {
              type: 'text/csv;charset=utf-8',
            }),
          };
        }
        return ok({});
      },
    });

    await user.selectOptions(await screen.findByLabelText('Filter by agent'), 'a1');
    await user.click(screen.getByRole('button', { name: 'Yearly' }));

    await waitFor(() => {
      expect(calls).toContainEqual(
        expect.objectContaining({
          method: 'GET',
          url: '/reports/period-detail',
          params: { period: '2026', agentId: 'a1' },
        }),
      );
    });
    expect(screen.queryByLabelText('Month')).toBeNull();

    // Switch trend chart to accessible Table view
    await user.click(screen.getByRole('button', { name: 'Table' }));
    expect(
      screen.getByRole('table', { name: 'Lead volume and outcomes by period' }),
    ).toBeInTheDocument();

    // Select Periods CSV and export via GET /reports/export.csv
    await user.selectOptions(screen.getByLabelText('CSV report type'), 'periods');
    await user.click(screen.getByRole('button', { name: /Export CSV/i }));

    await waitFor(() => {
      expect(calls).toContainEqual(
        expect.objectContaining({
          method: 'GET',
          url: '/reports/export.csv',
          params: {
            report: 'periods',
            granularity: 'year',
            from: '2026',
            to: '2026',
            agentId: 'a1',
          },
        }),
      );
    });
    expect(createObjectUrl).toHaveBeenCalledTimes(1);
    const downloadedBlob = createObjectUrl.mock.calls[0]?.[0] as Blob;
    expect(downloadedBlob).toBeInstanceOf(Blob);
    expect(downloadedBlob.type).toBe('text/csv;charset=utf-8');
    const bytes = new Uint8Array(await downloadedBlob.arrayBuffer());
    expect(Array.from(bytes.slice(0, 4))).toEqual([0xef, 0xbb, 0xbf, 0x50]);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    clickSpy.mockRestore();
    createObjectUrl.mockRestore();
    revokeObjectUrl.mockRestore();
  });

  it('renders empty states cleanly for an empty period', async () => {
    renderPage({
      ui: <ReportsPage />,
      path: '/admin/reports',
      url: '/admin/reports?mode=monthly&year=2025&month=1',
      handler: (call) => {
        if (call.url === '/reports/period-detail') return ok(emptyDetail);
        if (call.url === '/reports/trends') return ok({ granularity: 'day', buckets: [] });
        return ok({});
      },
    });

    expect(await screen.findByText('No agent data in this period')).toBeInTheDocument();
    expect(screen.getByText('No source data in this period')).toBeInTheDocument();
    expect(screen.getByText('No lost leads in this period')).toBeInTheDocument();
    expect(screen.getByText('No trend activity in this period')).toBeInTheDocument();
  });

  it('parses Blob JSON errors on /reports/export.csv failure', async () => {
    const { user } = renderPage({
      ui: (
        <ToastProvider>
          <ReportsPage />
        </ToastProvider>
      ),
      path: '/admin/reports',
      url: '/admin/reports?mode=monthly&year=2026&month=12',
      handler: (call) => {
        if (call.url === '/reports/period-detail') return ok(sampleDetail);
        if (call.url === '/reports/trends') return { status: 404, data: {} };
        if (call.url === '/reports/export.csv') {
          return {
            status: 429,
            data: new Blob(
              [
                JSON.stringify({
                  success: false,
                  error: {
                    code: 'RATE_LIMIT_EXCEEDED',
                    message: 'Too many report downloads this hour. Try again later.',
                  },
                }),
              ],
              { type: 'application/json' },
            ),
          };
        }
        return ok({});
      },
    });

    await user.click(await screen.findByRole('button', { name: /Export CSV/i }));
    expect(
      await screen.findByText('Too many report downloads this hour. Try again later.'),
    ).toBeInTheDocument();
  });

  it('shows error state with retry when /reports/period-detail fails', async () => {
    renderPage({
      ui: <ReportsPage />,
      path: '/admin/reports',
      url: '/admin/reports?mode=monthly&year=2026&month=12',
      handler: (call) => {
        if (call.url === '/reports/period-detail') {
          return { status: 500, data: { error: { code: 'INTERNAL_ERROR', message: 'Failed' } } };
        }
        return ok({});
      },
    });

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

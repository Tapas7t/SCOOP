import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/ui/Toast';
import { ok, renderPage } from '../../test/renderPage';
import type { ReportSummary } from './api';
import { ReportsPage } from './ReportsPage';

const sampleSummary: ReportSummary = {
  range: { from: '2026-12-01', to: '2026-12-31', timezone: 'Asia/Kolkata' },
  totals: { leads: 42, open: 25, won: 10, lost: 7, wonValue: 850_000_00, conversion: 23.8 },
  byStatus: { new: 10, contacted: 9, qualified: 6, won: 10, lost: 7 },
  funnel: [
    { stage: 'new', count: 42 },
    { stage: 'contacted', count: 32 },
    { stage: 'qualified', count: 18 },
    { stage: 'won', count: 10 },
  ],
  bySource: [
    { source: 'Website', leads: 25, won: 7 },
    { source: 'Referral', leads: 17, won: 3 },
  ],
  byLostReason: [
    { reason: 'Budget', count: 5 },
    { reason: null, count: 2 },
  ],
  attention: { overdue: 3, stale: 2, needsAssignment: 1 },
  agents: [
    {
      agentId: 'a1',
      name: 'Rahul Verma',
      status: 'active',
      assigned: 24,
      contacted: 20,
      won: 7,
      lost: 3,
      conversion: 29.2,
      medianFirstContactMs: 3_600_000,
      overdue: 1,
    },
    {
      agentId: 'a2',
      name: 'Priya Nair',
      status: 'active',
      assigned: 18,
      contacted: 12,
      won: 3,
      lost: 4,
      conversion: 16.7,
      medianFirstContactMs: 7_200_000,
      overdue: 2,
    },
  ],
};

describe('ReportsPage', () => {
  it('renders monthly summary, agent & source tables, SLA metrics, and handles 404 trends', async () => {
    renderPage({
      ui: <ReportsPage />,
      path: '/admin/reports',
      url: '/admin/reports?mode=monthly&year=2026&month=12',
      handler: (call) => {
        if (call.url === '/reports/summary') return ok(sampleSummary);
        if (call.url === '/reports/trends') return { status: 404, data: {} };
        return ok({});
      },
    });

    expect(await screen.findByRole('heading', { name: 'Reports' })).toBeInTheDocument();
    expect(screen.getByText(/December 2026/)).toBeInTheDocument();
    expect((await screen.findAllByText('Rahul Verma')).length).toBeGreaterThan(0);
    expect(screen.getByText(/GET \/reports\/trends/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Agent Performance' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Lead Source Performance' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'First-Contact & Live Queue' })).toBeInTheDocument();
    expect(
      screen.getByText(/Live operational status \(right now, all open leads\)/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Historical first-contact speed \(December 2026\)/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Lost Reasons' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Website' })).toHaveAttribute(
      'href',
      expect.stringContaining('/admin/leads?source=Website'),
    );
  });

  it('switches to Yearly mode, renders trend chart + table toggle, and exports CSV', async () => {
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
        if (call.url === '/reports/summary') return ok(sampleSummary);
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
              'content-disposition': 'attachment; filename="scoop-report-periods-2026.csv"',
            },
            data: new Blob(['\uFEFFPeriod,Leads,Source\r\n2026,42,Café\r\n'], {
              type: 'text/csv;charset=utf-8',
            }),
          };
        }
        return ok({});
      },
    });

    await screen.findByRole('heading', { name: 'Reports' });
    await user.selectOptions(await screen.findByLabelText('Filter by agent'), 'a1');
    await user.click(screen.getByRole('button', { name: 'Yearly' }));

    await waitFor(() => {
      expect(calls).toContainEqual(
        expect.objectContaining({
          method: 'GET',
          url: '/reports/summary',
          params: { from: '2026-01-01', to: '2026-12-31', agentId: 'a1' },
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
        if (call.url === '/reports/summary') return ok(sampleSummary);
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

  it('shows error state with retry when /reports/summary fails', async () => {
    renderPage({
      ui: <ReportsPage />,
      path: '/admin/reports',
      url: '/admin/reports?mode=monthly&year=2026&month=12',
      handler: (call) => {
        if (call.url === '/reports/summary') {
          return { status: 500, data: { error: { code: 'INTERNAL_ERROR', message: 'Failed' } } };
        }
        return ok({});
      },
    });

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

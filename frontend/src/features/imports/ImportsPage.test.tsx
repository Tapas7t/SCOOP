import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ok, renderPage } from '../../test/renderPage';
import { paginated } from '../leads/testData';
import { ImportsPage } from './ImportsPage';
import type { ImportJob } from './types';

function makeJob(overrides: Partial<ImportJob> = {}): ImportJob {
  return {
    id: 'imp1',
    fileName: 'leads.csv',
    fileSize: 120,
    status: 'uploaded',
    headers: ['Full Name', 'Mobile', 'Email', 'Budget'],
    preview: [
      ['Aarav Sharma', '98765 43210', '', '45L'],
      ['No Contact', '', '', '50L'],
    ],
    totalRows: 2,
    mapping: { name: null, phone: null, email: null, city: null, source: null, notes: null },
    keepExtra: true,
    duplicatePolicy: 'skip',
    distribution: { mode: 'none', agentId: null },
    counts: {
      processed: 0,
      created: 0,
      updated: 0,
      duplicates: 0,
      failed: 0,
      assigned: 0,
      unassigned: 0,
    },
    error: null,
    uploadedBy: { id: 'u1', name: 'Asha Admin' },
    createdAt: '2026-12-01T00:00:00.000Z',
    confirmedAt: null,
    startedAt: null,
    finishedAt: null,
    suggestedMapping: {
      name: 'Full Name',
      phone: 'Mobile',
      email: 'Email',
      city: null,
      source: null,
      notes: null,
    },
    ...overrides,
  };
}

describe('ImportsPage', () => {
  it('refuses Excel files with the Save As CSV hint', async () => {
    const { calls } = renderPage({
      ui: <ImportsPage />,
      path: '/admin/imports',
      url: '/admin/imports',
      handler: () => paginated([]),
    });
    const input = await screen.findByLabelText('Choose file');
    const file = new File(['x'], 'leads.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    // The file picker's accept=.csv would hide it; a dropped or forced file still gets checked.
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Excel files: open in Excel and use File → Save As → CSV (UTF-8)',
    );
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('uploads, maps, previews and starts an import', async () => {
    let job = makeJob();
    const { calls, user } = renderPage({
      ui: <ImportsPage />,
      path: '/admin/imports',
      url: '/admin/imports',
      handler: (call) => {
        if (call.url === '/imports' && call.method === 'POST')
          return { status: 201, data: { success: true, data: job } };
        if (call.url === '/imports/imp1/confirm') {
          job = makeJob({
            status: 'completed',
            counts: {
              processed: 2,
              created: 1,
              updated: 0,
              duplicates: 0,
              failed: 1,
              assigned: 1,
              unassigned: 0,
            },
            distribution: { mode: 'auto', agentId: null },
          });
          return { status: 202, data: { success: true, data: job } };
        }
        if (call.url === '/imports/imp1') return ok(job);
        if (call.url === '/team') return paginated([]);
        return paginated([]);
      },
    });

    await user.upload(
      await screen.findByLabelText('Choose file'),
      new File(['Full Name,Mobile\nA,1'], 'leads.csv', { type: 'text/csv' }),
    );

    // Map: suggestions applied; Budget left over as an extra field.
    expect(await screen.findByLabelText(/^Phone/)).toHaveValue('Mobile');
    expect(screen.getByText(/1 column: Budget/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    // Preview flags the row without contact details.
    expect(await screen.findByText('No phone or email: will fail')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await user.click(screen.getByRole('radio', { name: /Update them/ }));
    await user.click(screen.getByRole('button', { name: 'Start import' }));

    await waitFor(() => {
      expect(calls.find((c) => c.url === '/imports/imp1/confirm')?.body).toEqual({
        mapping: {
          name: 'Full Name',
          phone: 'Mobile',
          email: 'Email',
          city: null,
          source: null,
          notes: null,
        },
        keepExtra: true,
        duplicatePolicy: 'update',
        distribution: 'auto',
      });
    });
    expect(await screen.findByText(/Import finished/)).toBeInTheDocument();
    const created = screen.getByText('Created').closest('div');
    expect(within(created ?? document.body).getByText('1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download failed rows (CSV)' })).toBeInTheDocument();
  });

  it('needs a phone or email column before moving on', async () => {
    const { user } = renderPage({
      ui: <ImportsPage />,
      path: '/admin/imports',
      url: '/admin/imports?id=imp1',
      handler: (call) =>
        call.url === '/imports/imp1'
          ? ok(
              makeJob({
                suggestedMapping: {
                  name: 'Full Name',
                  phone: null,
                  email: null,
                  city: null,
                  source: null,
                  notes: null,
                },
              }),
            )
          : paginated([]),
    });
    await screen.findByLabelText(/^Phone/);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Map a phone or an email column');
  });
});

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { FakeReply } from '../../test/axiosMock';
import { ok, type RecordedCall, renderPage } from '../../test/renderPage';
import { paginated } from '../leads/testData';
import { ImportsPage } from './ImportsPage';
import { emptyMapping } from './mapping';
import type { CheckedRow, ImportCheck, ImportJob } from './types';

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
    mapping: emptyMapping(),
    keepExtra: true,
    duplicatePolicy: 'skip',
    distribution: { mode: 'none', agentId: null },
    counts: {
      processed: 0,
      created: 0,
      updated: 0,
      duplicates: 0,
      failed: 0,
      errors: 0,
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
      ...emptyMapping(),
      name: 'Full Name',
      phone: 'Mobile',
      email: 'Email',
    },
    uncertainMapping: emptyMapping(),
    ...overrides,
  };
}

function makeRow(row: number, overrides: Partial<CheckedRow> = {}): CheckedRow {
  return {
    row,
    status: 'valid',
    duplicateOf: null,
    reason: null,
    values: {
      name: `Person ${String(row)}`,
      phone: '+919876543210',
      email: '',
      city: '',
      source: '',
      notes: '',
    },
    ...overrides,
  };
}
function makeCheck(overrides: Partial<ImportCheck> = {}): ImportCheck {
  const bad = makeRow(3, { status: 'invalid', reason: 'Phone or email is required' });
  return {
    totalRows: 2,
    counts: { valid: 1, invalid: 1, duplicatesInFile: 0, duplicatesExisting: 0 },
    preview: [makeRow(2), bad],
    problems: [bad],
    extraColumns: { kept: ['Budget'], dropped: [] },
    ...overrides,
  };
}

/** The page on one uploaded import; `answer` may take over any call. */
function openImport(job: () => ImportJob, answer: (call: RecordedCall) => FakeReply | null) {
  return renderPage({
    ui: <ImportsPage />,
    path: '/admin/imports',
    url: '/admin/imports?id=imp1',
    handler: (call) => answer(call) ?? (call.url === '/imports/imp1' ? ok(job()) : paginated([])),
  });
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
        if (call.url === '/imports/imp1/check') {
          return ok(
            makeCheck({
              counts: { valid: 1, invalid: 1, duplicatesInFile: 0, duplicatesExisting: 3 },
            }),
          );
        }
        if (call.url === '/imports/imp1/confirm') {
          job = makeJob({
            status: 'completed',
            counts: {
              processed: 2,
              created: 1,
              updated: 0,
              duplicates: 0,
              failed: 1,
              errors: 0,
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

    // The check says what happens to each row.
    expect(await screen.findByText('Phone or email is required')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getByText('1 will be imported as new leads')).toBeInTheDocument();
    expect(screen.getByText('3 already in Scoop will be skipped')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Update them/ }));
    expect(screen.getByText('3 already in Scoop will be updated')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start import' }));

    await waitFor(() => {
      expect(calls.find((c) => c.url === '/imports/imp1/confirm')?.body).toEqual({
        mapping: { ...emptyMapping(), name: 'Full Name', phone: 'Mobile', email: 'Email' },
        keepExtra: true,
        duplicatePolicy: 'update',
        distribution: 'auto',
      });
    });
    expect(await screen.findByText(/Import finished/)).toBeInTheDocument();
    const created = screen.getAllByText('Imported')[0]?.closest('div');
    expect(within(created ?? document.body).getByText('1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download error report (CSV)' })).toBeInTheDocument();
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
                suggestedMapping: { ...emptyMapping(), name: 'Full Name' },
              }),
            )
          : paginated([]),
    });
    await screen.findByLabelText(/^Phone/);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Map a phone or an email column');
  });

  it('maps an uncertain column only after a clear yes', async () => {
    const job = makeJob({
      headers: ['First Name', 'Surname', 'Full Name', 'Alt Phone'],
      suggestedMapping: { ...emptyMapping(), name: 'Full Name' },
      uncertainMapping: { ...emptyMapping(), phone: 'Alt Phone' },
    });
    const { user, calls } = openImport(
      () => job,
      (call) => (call.url === '/imports/imp1/check' ? ok(makeCheck()) : null),
    );
    const phone = await screen.findByLabelText('Phone');
    expect(phone).toHaveValue('');
    // Not confirmed: there is no contact column, so there is no way on.
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Map a phone or an email column');
    await user.click(screen.getByRole('button', { name: 'Use Alt Phone as phone' }));
    expect(phone).toHaveValue('Alt Phone');
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
    // A column in use can't be chosen for a second field.
    const inEmail = within(screen.getByLabelText('Email'));
    expect(inEmail.getByRole('option', { name: 'Alt Phone' })).toBeDisabled();

    // First name takes the place of the full name.
    await user.selectOptions(screen.getByLabelText('First name'), 'First Name');
    expect(screen.getByLabelText('Full name')).toHaveValue('');
    await user.selectOptions(screen.getByLabelText('Last name'), 'Surname');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Phone or email is required');
    expect(calls.find((c) => c.url === '/imports/imp1/check')?.body).toEqual({
      mapping: {
        ...emptyMapping(),
        firstName: 'First Name',
        lastName: 'Surname',
        phone: 'Alt Phone',
      },
      keepExtra: true,
    });
  });

  it('shows the kinds of rows, problems from the whole file, and columns that stay out', async () => {
    const far = makeRow(4_321, {
      status: 'duplicate',
      duplicateOf: 'existing',
      reason: 'Already a lead in Scoop (same email)',
    });
    const { user } = openImport(makeJob, (call) =>
      call.url === '/imports/imp1/check'
        ? ok(
            makeCheck({
              totalRows: 5_000,
              counts: { valid: 4_990, invalid: 0, duplicatesInFile: 4, duplicatesExisting: 6 },
              preview: [makeRow(2)],
              problems: [far],
              extraColumns: { kept: [], dropped: ['Fax'] },
            }),
          )
        : null,
    );
    await user.click(await screen.findByRole('button', { name: 'Next' }));
    expect(await screen.findByText(/All 5,000 rows were checked/)).toBeInTheDocument();
    expect(screen.getByText('4,990')).toBeInTheDocument();
    expect(screen.getByText(/will not be imported: Fax/)).toBeInTheDocument();
    expect(screen.queryByText('4321')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Rows with a problem' }));
    expect(screen.getByText('4321')).toBeInTheDocument();
    expect(screen.getByText('Duplicate')).toBeInTheDocument();
    expect(screen.getByText('Already a lead in Scoop (same email)')).toBeInTheDocument();
  });

  it('shows a loading state, then a failed check with a way to try again', async () => {
    let fail = true;
    const { user } = openImport(makeJob, (call) => {
      if (call.url !== '/imports/imp1/check') return null;
      if (!fail) return ok(makeCheck());
      return {
        status: 429,
        data: {
          success: false,
          error: { code: 'RATE_LIMIT_EXCEEDED', message: 'Too many file checks this hour.' },
        },
      };
    });
    await user.click(await screen.findByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Too many file checks this hour.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Phone or email is required')).toBeInTheDocument();
  });

  it("doesn't start an import that would do nothing", async () => {
    const { user, calls } = openImport(makeJob, (call) => {
      if (call.url === '/imports/imp1/check') {
        return ok(
          makeCheck({
            counts: { valid: 0, invalid: 0, duplicatesInFile: 0, duplicatesExisting: 2 },
          }),
        );
      }
      return null;
    });
    await user.click(await screen.findByRole('button', { name: 'Next' }));
    await screen.findByText('Already in Scoop');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Start import' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Every row would be skipped');
    expect(calls.some((c) => c.url.endsWith('/confirm'))).toBe(false);
  });

  it('shows the running import when it was started already', async () => {
    let job = makeJob();
    const { user, calls } = openImport(
      () => job,
      (call) => {
        if (call.url === '/imports/imp1/check') return ok(makeCheck());
        if (call.url !== '/imports/imp1/confirm') return null;
        job = makeJob({ status: 'processing', totalRows: 1_000 });
        return {
          status: 409,
          data: { success: false, error: { code: 'CONFLICT', message: 'Already started' } },
        };
      },
    );
    await user.click(await screen.findByRole('button', { name: 'Next' }));
    await screen.findByText('Phone or email is required');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    // Two quick clicks send one request.
    await user.dblClick(screen.getByRole('button', { name: 'Start import' }));
    expect(await screen.findByRole('progressbar')).toBeInTheDocument();
    expect(calls.filter((c) => c.url.endsWith('/confirm'))).toHaveLength(1);
  });

  it('picks up a running import after a refresh and follows it to its results', async () => {
    const counts = { ...makeJob().counts, processed: 500, created: 500 };
    let job = makeJob({ status: 'queued', totalRows: 1_000, counts });
    openImport(
      () => job,
      () => null,
    );
    expect(await screen.findByText(/Paused after 500 rows/)).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
    expect(screen.queryByRole('button', { name: 'Import another file' })).toBeNull();

    job = makeJob({
      status: 'failed',
      totalRows: 1_000,
      error: 'Something went wrong while importing.',
      counts: { ...counts, processed: 600, created: 580, duplicates: 5, failed: 15, errors: 2 },
      problems: [{ row: 7, kind: 'failed', reason: 'Invalid phone number' }],
    });
    expect(
      await screen.findByText('Something went wrong while importing.', {}, { timeout: 4_000 }),
    ).toBeInTheDocument();
    const stat = (label: string) => screen.getByText(label).nextElementSibling?.textContent;
    expect(stat('Total rows')).toBe('1,000');
    expect(stat('Imported')).toBe('580');
    expect(stat('Duplicates skipped')).toBe('5');
    expect(stat('Invalid')).toBe('13');
    expect(stat('Failed to save')).toBe('2');
    expect(stat('Not processed')).toBe('400');
    expect(screen.getByText('Row 7')).toBeInTheDocument();
    expect(screen.getByText('Invalid phone number')).toBeInTheDocument();
    expect(screen.getByText(/The first 1 of 20/)).toBeInTheDocument();
  });

  it('lists past imports with their results, and offers a sample file', async () => {
    const createObjectURL = vi.fn(() => 'blob:sample');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const running = makeJob({
      status: 'processing',
      totalRows: 200,
      counts: { ...makeJob().counts, processed: 90, created: 80, duplicates: 7, failed: 3 },
    });
    const { user } = renderPage({
      ui: <ImportsPage />,
      path: '/admin/imports',
      url: '/admin/imports',
      handler: (call) => (call.url === '/imports/imp1' ? ok(running) : paginated([running])),
    });
    const row = (await screen.findByRole('button', { name: 'leads.csv' })).closest('tr');
    const cells = within(row ?? document.body);
    for (const text of ['Importing 45%', '200', '80', '7', '3']) {
      expect(cells.getByText(text)).toBeInTheDocument();
    }
    await user.click(screen.getByRole('button', { name: 'Download sample CSV' }));
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    click.mockRestore();
    // Opening it from the list shows its progress.
    await user.click(cells.getByRole('button', { name: 'leads.csv' }));
    expect(await screen.findByRole('progressbar')).toBeInTheDocument();
  });
});

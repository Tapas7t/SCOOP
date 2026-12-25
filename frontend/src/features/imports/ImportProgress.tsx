import { useState } from 'react';
import { Link } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { toApiError } from '../../lib/api/errors';
import { formatDateTime } from '../../lib/format';
import { downloadErrorsCsv } from './api';
import { isRunning, percentDone } from './progress';
import type { ImportJob } from './types';

function Stat({
  label,
  value,
  tone = 'slate',
}: {
  label: string;
  value: number;
  tone?: 'slate' | 'green' | 'amber' | 'red';
}) {
  const colors = {
    slate: 'text-gray-900',
    green: 'text-emerald-700',
    amber: 'text-amber-700',
    red: 'text-red-700',
  };
  return (
    <div className="border-l border-gray-100 py-1 pl-4">
      <dt className="text-xs text-gray-500">{label}</dt>
      <dd className={`text-xl font-semibold ${colors[tone]}`}>{value.toLocaleString('en-IN')}</dd>
    </div>
  );
}

/** Progress while running (IMP-6), then the summary (IMP-7). */
export function ImportProgress({ job, onNew }: { job: ImportJob; onNew: () => void }) {
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const running = isRunning(job);
  const c = job.counts;
  const percent = percentDone(job);
  const errors = c.errors ?? 0;
  const notReached = job.status === 'failed' ? Math.max(0, job.totalRows - c.processed) : 0;
  const problems = c.failed + c.duplicates;

  const download = async () => {
    setDownloadError(null);
    setDownloading(true);
    try {
      await downloadErrorsCsv(job);
    } catch (err) {
      setDownloadError(toApiError(err).message);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm font-medium text-gray-900">{job.fileName}</p>
        <p className="text-xs text-gray-500">
          {job.totalRows.toLocaleString('en-IN')} rows
          {job.finishedAt ? ` · finished ${formatDateTime(job.finishedAt)}` : ''}
        </p>
      </div>

      {running && (
        <div role="status" aria-live="polite" className="space-y-2">
          <div
            className="h-3 overflow-hidden rounded-full bg-gray-200"
            role="progressbar"
            aria-label="Import progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <div
              className="h-full bg-brand-600 transition-[width]"
              style={{ width: `${String(percent)}%` }}
            />
          </div>
          <p className="text-sm text-gray-700">
            {job.status === 'queued'
              ? c.processed > 0
                ? `Paused after ${c.processed.toLocaleString('en-IN')} rows. It continues by itself shortly.`
                : 'Waiting to start…'
              : `Processed ${c.processed.toLocaleString('en-IN')} of ${job.totalRows.toLocaleString('en-IN')} rows (${String(percent)}%)`}
          </p>
          <p className="text-xs text-gray-500">
            You can leave or refresh this page: the import goes on, and we'll notify you when it is
            done. Find it again under Past imports.
          </p>
        </div>
      )}

      {job.status === 'failed' && <Alert tone="error">{job.error ?? 'The import failed.'}</Alert>}
      {job.status === 'expired' && (
        <Alert tone="warning">
          This upload was never confirmed and has expired. Upload it again.
        </Alert>
      )}
      {job.status === 'completed' && (
        <Alert tone="success">
          Import finished. {c.created.toLocaleString('en-IN')} new lead{c.created === 1 ? '' : 's'}
          {c.updated ? `, ${c.updated.toLocaleString('en-IN')} updated` : ''}.
        </Alert>
      )}

      {job.status !== 'uploaded' && job.status !== 'expired' && (
        <dl className="grid grid-cols-2 gap-y-4 sm:grid-cols-4">
          <Stat label="Total rows" value={job.totalRows} />
          <Stat label="Imported" value={c.created} tone="green" />
          <Stat label="Updated" value={c.updated} />
          <Stat
            label="Duplicates skipped"
            value={c.duplicates}
            tone={c.duplicates ? 'amber' : 'slate'}
          />
          <Stat
            label="Invalid"
            value={c.failed - errors}
            tone={c.failed > errors ? 'red' : 'slate'}
          />
          <Stat label="Failed to save" value={errors} tone={errors ? 'red' : 'slate'} />
          {notReached > 0 && <Stat label="Not processed" value={notReached} tone="red" />}
          <Stat label="Assigned" value={c.assigned} />
          <Stat
            label="Unassigned"
            value={c.unassigned}
            tone={c.unassigned && job.distribution.mode !== 'none' ? 'amber' : 'slate'}
          />
        </dl>
      )}

      {!running && c.unassigned > 0 && job.distribution.mode !== 'none' && (
        <Alert tone="warning">
          {c.unassigned.toLocaleString('en-IN')} lead{c.unassigned === 1 ? '' : 's'} could not be
          assigned:{' '}
          {job.distribution.mode === 'agent'
            ? 'the chosen agent is no longer active.'
            : 'every agent was away or at their lead cap.'}{' '}
          <Link to="/admin/leads?flags=needsAssignment" className="font-semibold underline">
            Assign them
          </Link>
        </Alert>
      )}
      {!running && (job.problems?.length ?? 0) > 0 && (
        <div>
          <h3 className="text-sm font-semibold text-gray-900">Why rows were left out</h3>
          <ul className="mt-2 divide-y divide-gray-100 border-y border-gray-100 text-sm">
            {job.problems?.map((p) => (
              <li key={p.row} className="flex gap-4 py-2">
                <span className="w-20 shrink-0 text-gray-500">Row {p.row}</span>
                <span className="min-w-0 text-gray-800">{p.reason}</span>
              </li>
            ))}
          </ul>
          {problems > (job.problems?.length ?? 0) && (
            <p className="mt-2 text-xs text-gray-500">
              The first {job.problems?.length} of {problems.toLocaleString('en-IN')}. The error
              report has them all.
            </p>
          )}
        </div>
      )}
      {downloadError && <Alert tone="error">{downloadError}</Alert>}

      {!running && (
        <div className="flex flex-wrap gap-2">
          {problems > 0 && (
            <Button variant="secondary" loading={downloading} onClick={() => void download()}>
              Download error report (CSV)
            </Button>
          )}
          {c.created > 0 && (
            <Link
              to="/admin/leads"
              className="inline-flex min-h-10 items-center rounded-lg px-4 text-sm font-semibold text-brand-700 hover:bg-brand-50"
            >
              View leads
            </Link>
          )}
          <Button onClick={onNew}>Import another file</Button>
        </div>
      )}
    </div>
  );
}

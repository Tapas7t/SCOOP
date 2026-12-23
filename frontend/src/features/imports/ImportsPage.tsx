import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Pagination } from '../../components/ui/Pagination';
import { PageHeader } from '../../components/ui/Panel';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import { Spinner } from '../../components/ui/Spinner';
import { toApiError } from '../../lib/api/errors';
import { formatRelative } from '../../lib/format';
import { applyMappingDefaults, setColumn } from './mapping';
import { useConfirmImport, useImportCheck, useImportJob, useImports } from './api';
import { ImportProgress } from './ImportProgress';
import { isRunning, percentDone } from './progress';
import { CheckStep, MapStep, OptionsStep, Stepper, UploadStep } from './steps';
import type { ImportJob, ImportMapping, ImportStatus } from './types';

const STATUS_BADGE: Record<
  ImportStatus,
  { tone: 'green' | 'amber' | 'red' | 'slate' | 'blue'; label: string }
> = {
  uploaded: { tone: 'slate', label: 'Not started' },
  queued: { tone: 'blue', label: 'Queued' },
  processing: { tone: 'blue', label: 'Importing' },
  completed: { tone: 'green', label: 'Completed' },
  failed: { tone: 'red', label: 'Failed' },
  expired: { tone: 'slate', label: 'Expired' },
};

/** Map → check → confirm for an uploaded file, then start it. */
function Wizard({ job, onStarted }: { job: ImportJob; onStarted: (job: ImportJob) => void }) {
  const [step, setStep] = useState(1);
  const [mapping, setMapping] = useState<ImportMapping>(() => applyMappingDefaults(job));
  const [keepExtra, setKeepExtra] = useState(true);
  const [duplicatePolicy, setDuplicatePolicy] = useState<'skip' | 'update'>('skip');
  const [distribution, setDistribution] = useState('auto');
  const [error, setError] = useState<string | null>(null);
  const confirm = useConfirmImport();
  const check = useImportCheck(job.id, { mapping, keepExtra }, step >= 2);
  // Stays on once the import started, until its progress replaces this form.
  const [started, setStarted] = useState(false);
  const starting = useRef(false);
  const top = useRef<HTMLDivElement>(null);
  const firstRender = useRef(true);
  // On a phone the Next button is far down the page: bring the new step's top into view.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    top.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [step]);
  const hasContact = mapping.phone !== null || mapping.email !== null;

  // Rows that would do something: new leads, and known ones when they are to be updated.
  const useful = check.data
    ? check.data.counts.valid +
      (duplicatePolicy === 'update' ? check.data.counts.duplicatesExisting : 0)
    : 0;

  const next = () => {
    setError(null);
    if (step === 1 && !hasContact) {
      setError('Map a phone or an email column: every lead needs one.');
      return;
    }
    if (
      step === 2 &&
      check.data?.counts.valid === 0 &&
      check.data.counts.duplicatesExisting === 0
    ) {
      setError('No row can be imported. Go back to check the columns, or correct the file.');
      return;
    }
    setStep((s) => s + 1);
  };

  const start = async () => {
    setError(null);
    if (distribution === '') {
      setError('Choose the agent who gets the leads.');
      return;
    }
    if (useful === 0) {
      setError('Every row would be skipped. Choose to update the leads already in Scoop.');
      return;
    }
    if (starting.current) return; // a second click before the button shows it is busy
    starting.current = true;
    try {
      onStarted(
        await confirm.mutateAsync({
          id: job.id,
          mapping,
          keepExtra,
          duplicatePolicy,
          distribution,
        }),
      );
      setStarted(true);
    } catch (err) {
      const apiError = toApiError(err);
      // Started already (a second tab, or an answer that got lost): show how it is going.
      if (apiError.code === 'CONFLICT') {
        setStarted(true);
        onStarted(job);
        return;
      }
      starting.current = false;
      const fieldMessages = Object.values(apiError.fields ?? {}).flat();
      setError(fieldMessages[0] ?? apiError.message);
    }
  };

  return (
    <div ref={top} className="scroll-mt-20 space-y-5">
      <Stepper current={step} />
      {error && <Alert tone="error">{error}</Alert>}
      {step === 1 && (
        <MapStep
          job={job}
          mapping={mapping}
          keepExtra={keepExtra}
          onKeepExtra={setKeepExtra}
          onChange={(field, header) => {
            setMapping((m) => setColumn(m, field, header));
          }}
        />
      )}
      {step === 2 && <CheckStep check={check} mapping={mapping} />}
      {step === 3 && check.data && (
        <OptionsStep
          job={job}
          check={check.data}
          duplicatePolicy={duplicatePolicy}
          distribution={distribution}
          onDuplicatePolicy={setDuplicatePolicy}
          onDistribution={setDistribution}
        />
      )}
      <div className="flex justify-between gap-2 border-t border-gray-100 pt-4">
        <Button
          variant="secondary"
          disabled={step === 1 || confirm.isPending || started}
          onClick={() => {
            setError(null);
            setStep((s) => s - 1);
          }}
        >
          Back
        </Button>
        {step < 3 ? (
          <Button onClick={next} disabled={step === 2 && !check.data}>
            Next
          </Button>
        ) : (
          <Button loading={confirm.isPending || started} onClick={() => void start()}>
            Start import
          </Button>
        )}
      </div>
    </div>
  );
}

function History({ onOpen }: { onOpen: (id: string) => void }) {
  const [page, setPage] = useState(1);
  const imports = useImports(page);
  if (imports.isPending) return <SkeletonBlock label="Loading past imports" rows={3} />;
  if (imports.isError) return <Alert tone="error">{toApiError(imports.error).message}</Alert>;
  if (imports.data.data.length === 0) {
    return <p className="text-sm text-gray-500">Your past imports will be listed here.</p>;
  }
  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold text-gray-900">Past imports</h2>
      <div className="overflow-x-auto rounded-xl bg-white border border-gray-200 shadow-panel">
        <table className="w-full min-w-[760px] text-left text-sm [&_td:first-child]:pl-6 [&_th:first-child]:pl-6">
          <thead className="bg-gray-50 text-xs font-medium text-gray-500">
            <tr>
              <th className="px-4 py-3">File</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Rows</th>
              <th className="px-4 py-3 text-right">Imported</th>
              <th className="px-4 py-3 text-right">Duplicates</th>
              <th className="px-4 py-3 text-right">Failed</th>
              <th className="px-4 py-3">By</th>
              <th className="px-4 py-3">When</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {imports.data.data.map((imp) => (
              <tr key={imp.id}>
                <td className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => {
                      onOpen(imp.id);
                    }}
                    className="font-medium text-gray-900 hover:text-brand-700 hover:underline"
                  >
                    {imp.fileName}
                  </button>
                </td>
                <td className="px-4 py-3">
                  <Badge tone={STATUS_BADGE[imp.status].tone}>
                    {STATUS_BADGE[imp.status].label}
                    {imp.status === 'processing' && ` ${String(percentDone(imp))}%`}
                  </Badge>
                </td>
                <td className="px-4 py-3 text-right">{imp.totalRows.toLocaleString('en-IN')}</td>
                <td className="px-4 py-3 text-right">
                  {imp.counts.created.toLocaleString('en-IN')}
                </td>
                <td className="px-4 py-3 text-right">
                  {imp.counts.duplicates.toLocaleString('en-IN')}
                </td>
                <td className="px-4 py-3 text-right">
                  {imp.counts.failed.toLocaleString('en-IN')}
                </td>
                <td className="px-4 py-3 text-gray-600">{imp.uploadedBy.name ?? '—'}</td>
                <td className="px-4 py-3 text-gray-500">{formatRelative(imp.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination
        page={imports.data.pagination.page}
        totalPages={imports.data.pagination.totalPages}
        total={imports.data.pagination.total}
        onPage={setPage}
      />
    </section>
  );
}

/** Admin Imports (PRD §4.3): upload → map → preview → options → progress → summary. */
export function ImportsPage() {
  const [params, setParams] = useSearchParams();
  const id = params.get('id');
  const job = useImportJob(id);

  const open = (importId: string | null) => {
    setParams(importId ? { id: importId } : {}, { replace: false });
  };

  let body;
  if (id === null) {
    body = (
      <>
        <Stepper current={0} />
        <UploadStep
          onUploaded={(uploaded) => {
            open(uploaded.id);
          }}
        />
      </>
    );
  } else if (job.isPending) {
    body = (
      <div role="status" className="flex justify-center py-12 text-brand-600">
        <Spinner className="size-6" />
        <span className="sr-only">Loading import</span>
      </div>
    );
  } else if (job.isError) {
    body = (
      <div className="space-y-3">
        <Alert tone="error">{toApiError(job.error).message}</Alert>
        <Button
          variant="secondary"
          onClick={() => {
            open(null);
          }}
        >
          Start a new import
        </Button>
      </div>
    );
  } else if (job.data.status === 'uploaded') {
    body = (
      <Wizard
        key={job.data.id}
        job={job.data}
        onStarted={() => {
          void job.refetch();
        }}
      />
    );
  } else {
    body = (
      <>
        <Stepper current={isRunning(job.data) ? 4 : 5} />
        <ImportProgress
          job={job.data}
          onNew={() => {
            open(null);
          }}
        />
      </>
    );
  }

  return (
    <section className="space-y-6">
      <PageHeader title="Imports" description="Upload a CSV of leads, check it, then import." />
      <div className="space-y-5 rounded-xl border border-gray-200 bg-white p-6 shadow-panel">
        {body}
      </div>
      <History onOpen={open} />
    </section>
  );
}

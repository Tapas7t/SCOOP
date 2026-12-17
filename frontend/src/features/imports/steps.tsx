import { type DragEvent, useRef, useState } from 'react';
import { UploadIcon } from '../../components/icons';
import { Alert } from '../../components/ui/Alert';
import { SelectField } from '../../components/ui/SelectField';
import { toApiError } from '../../lib/api/errors';
import { useActiveAgents } from '../team/api';
import { useUploadImport } from './api';
import { checkFile, STEPS } from './checkFile';
import {
  EXCEL_HINT,
  FIELD_LABEL,
  IMPORT_FIELDS,
  type ImportField,
  type ImportJob,
  type ImportMapping,
  MAX_UPLOAD_MB,
} from './types';

export function Stepper({ current }: { current: number }) {
  return (
    <ol className="flex flex-wrap gap-x-4 gap-y-2 text-sm" aria-label="Import steps">
      {STEPS.map((label, i) => {
        const state = i < current ? 'done' : i === current ? 'current' : 'todo';
        return (
          <li
            key={label}
            aria-current={state === 'current' ? 'step' : undefined}
            className="flex items-center gap-2"
          >
            <span
              className={`flex size-6 items-center justify-center rounded-full text-xs font-semibold ${
                state === 'current'
                  ? 'bg-brand-600 text-white'
                  : state === 'done'
                    ? 'bg-brand-100 text-brand-700'
                    : 'bg-slate-200 text-slate-600'
              }`}
            >
              {i + 1}
            </span>
            <span className={state === 'current' ? 'font-medium text-slate-900' : 'text-slate-600'}>
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function UploadStep({ onUploaded }: { onUploaded: (job: ImportJob) => void }) {
  const upload = useUploadImport();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);

  const send = async (file: File | undefined) => {
    if (!file) return;
    const problem = checkFile(file);
    setError(problem);
    if (problem) return;
    setProgress(0);
    try {
      const job = await upload.mutateAsync({ file, onProgress: setProgress });
      onUploaded(job);
    } catch (err) {
      setError(toApiError(err).message);
    } finally {
      setProgress(null);
      if (input.current) input.current.value = '';
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void send(event.dataTransfer.files[0]);
  };

  return (
    <div className="space-y-4">
      {error && <Alert tone="error">{error}</Alert>}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => {
          setDragging(false);
        }}
        onDrop={onDrop}
        className={`flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed p-8 text-center ${
          dragging ? 'border-brand-500 bg-brand-50' : 'border-slate-300 bg-white'
        }`}
      >
        <UploadIcon className="size-8 text-slate-400" />
        <div>
          <p className="text-sm font-medium text-slate-900">Drop a CSV file here, or</p>
          <label className="mt-2 inline-flex cursor-pointer items-center rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-600">
            Choose file
            <input
              ref={input}
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              disabled={progress !== null}
              onChange={(e) => void send(e.target.files?.[0])}
            />
          </label>
        </div>
        <p className="text-xs text-slate-500">
          CSV up to {MAX_UPLOAD_MB} MB and 50,000 rows. The first row must hold the column names.
        </p>
        {progress !== null && (
          <div className="w-full max-w-xs" role="status">
            <div className="h-2 overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full bg-brand-600"
                style={{ width: `${String(Math.round(progress * 100))}%` }}
              />
            </div>
            <p className="mt-1 text-xs text-slate-500">Uploading and reading the file…</p>
          </div>
        )}
      </div>
      <Alert tone="info">
        <strong>{EXCEL_HINT}.</strong> Only import people who agreed to be contacted, and follow DND
        / telemarketing rules for your business.
      </Alert>
    </div>
  );
}

export function MapStep({
  job,
  mapping,
  keepExtra,
  onChange,
  onKeepExtra,
}: {
  job: ImportJob;
  mapping: ImportMapping;
  keepExtra: boolean;
  onChange: (field: ImportField, header: string | null) => void;
  onKeepExtra: (value: boolean) => void;
}) {
  const used = new Set(Object.values(mapping).filter((v): v is string => v !== null));
  const extraCount = job.headers.filter((h) => !used.has(h)).length;
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        We matched your columns where we could. A phone or an email column is required.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {IMPORT_FIELDS.map((field) => (
          <SelectField
            key={field}
            label={`${FIELD_LABEL[field]}${field === 'phone' || field === 'email' ? ' (phone or email required)' : ''}`}
            value={mapping[field] ?? ''}
            onChange={(e) => {
              onChange(field, e.target.value === '' ? null : e.target.value);
            }}
          >
            <option value="">Not imported</option>
            {job.headers.map((h) => (
              <option key={h} value={h} disabled={used.has(h) && mapping[field] !== h}>
                {h}
              </option>
            ))}
          </SelectField>
        ))}
      </div>
      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4"
          checked={keepExtra}
          onChange={(e) => {
            onKeepExtra(e.target.checked);
          }}
        />
        <span>
          <span className="font-medium text-slate-900">Keep the other columns as extra fields</span>
          <span className="block text-slate-500">
            {extraCount === 0
              ? 'Every column is mapped.'
              : `${String(extraCount)} column${extraCount === 1 ? '' : 's'}: ${job.headers
                  .filter((h) => !used.has(h))
                  .slice(0, 6)
                  .join(', ')}${extraCount > 6 ? '…' : ''}`}
          </span>
        </span>
      </label>
    </div>
  );
}

export function PreviewStep({ job, mapping }: { job: ImportJob; mapping: ImportMapping }) {
  const index = new Map(job.headers.map((h, i) => [h, i]));
  const value = (row: string[], field: ImportField) => {
    const header = mapping[field];
    const i = header === null ? undefined : index.get(header);
    return i === undefined ? '' : (row[i] ?? '').trim();
  };
  const columns = IMPORT_FIELDS.filter((f) => mapping[f] !== null);
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">
        The first {job.preview.length} of {job.totalRows.toLocaleString('en-IN')} rows, as they will
        be imported. Phones are converted to international format when saved.
      </p>
      <div className="overflow-x-auto rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="bg-slate-50 text-xs font-medium tracking-wide text-slate-500 uppercase">
            <tr>
              <th className="px-3 py-2">Row</th>
              {columns.map((f) => (
                <th key={f} className="px-3 py-2">
                  {FIELD_LABEL[f]}
                </th>
              ))}
              <th className="px-3 py-2">Check</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {job.preview.map((row, i) => {
              const ok = value(row, 'phone') !== '' || value(row, 'email') !== '';
              return (
                <tr key={i} className={ok ? '' : 'bg-red-50'}>
                  <td className="px-3 py-2 text-slate-500">{i + 2}</td>
                  {columns.map((f) => (
                    <td key={f} className="max-w-48 truncate px-3 py-2 text-slate-800">
                      {value(row, f)}
                    </td>
                  ))}
                  <td className="px-3 py-2 text-xs">
                    {ok ? (
                      <span className="text-emerald-700">OK</span>
                    ) : (
                      <span className="font-medium text-red-700">No phone or email: will fail</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function OptionsStep({
  job,
  duplicatePolicy,
  distribution,
  onDuplicatePolicy,
  onDistribution,
}: {
  job: ImportJob;
  duplicatePolicy: 'skip' | 'update';
  distribution: string;
  onDuplicatePolicy: (value: 'skip' | 'update') => void;
  onDistribution: (value: string) => void;
}) {
  const agents = useActiveAgents();
  const mode = distribution === 'auto' || distribution === 'none' ? distribution : 'agent';
  const radio = 'flex gap-3 rounded-lg p-3 ring-1 ring-slate-200 has-checked:ring-brand-500';
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <fieldset className="space-y-3">
        <legend className="mb-2 text-sm font-semibold text-slate-900">
          Leads already in Scoop (same phone or email)
        </legend>
        <label className={radio}>
          <input
            type="radio"
            name="duplicates"
            className="mt-1"
            checked={duplicatePolicy === 'skip'}
            onChange={() => {
              onDuplicatePolicy('skip');
            }}
          />
          <span>
            <span className="block text-sm font-medium">Skip them</span>
            <span className="block text-sm text-slate-600">
              Listed in the failed-rows file as skipped duplicates.
            </span>
          </span>
        </label>
        <label className={radio}>
          <input
            type="radio"
            name="duplicates"
            className="mt-1"
            checked={duplicatePolicy === 'update'}
            onChange={() => {
              onDuplicatePolicy('update');
            }}
          />
          <span>
            <span className="block text-sm font-medium">Update them</span>
            <span className="block text-sm text-slate-600">
              Name, city, source and extra fields are updated. Phone, email, status and agent stay
              as they are.
            </span>
          </span>
        </label>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="mb-2 text-sm font-semibold text-slate-900">
          Who gets the new leads
        </legend>
        <label className={radio}>
          <input
            type="radio"
            name="distribution"
            className="mt-1"
            checked={mode === 'auto'}
            onChange={() => {
              onDistribution('auto');
            }}
          />
          <span>
            <span className="block text-sm font-medium">Share round-robin</span>
            <span className="block text-sm text-slate-600">
              Across available agents under their cap, continuing where the last import stopped.
            </span>
          </span>
        </label>
        <label className={radio}>
          <input
            type="radio"
            name="distribution"
            className="mt-1"
            checked={mode === 'agent'}
            onChange={() => {
              onDistribution(agents.data?.[0]?.id ?? '');
            }}
          />
          <span className="flex-1">
            <span className="block text-sm font-medium">Give them all to one agent</span>
            {mode === 'agent' && (
              <SelectField
                label="Agent"
                hideLabel
                className="mt-2"
                value={distribution}
                onChange={(e) => {
                  onDistribution(e.target.value);
                }}
              >
                <option value="">Choose an agent…</option>
                {(agents.data ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.openLeads} open)
                  </option>
                ))}
              </SelectField>
            )}
          </span>
        </label>
        <label className={radio}>
          <input
            type="radio"
            name="distribution"
            className="mt-1"
            checked={mode === 'none'}
            onChange={() => {
              onDistribution('none');
            }}
          />
          <span>
            <span className="block text-sm font-medium">Leave them unassigned</span>
            <span className="block text-sm text-slate-600">Assign later from the Leads page.</span>
          </span>
        </label>
      </fieldset>
      <p className="text-sm text-slate-600 lg:col-span-2">
        Ready to import {job.totalRows.toLocaleString('en-IN')} rows from{' '}
        <strong>{job.fileName}</strong>.
      </p>
    </div>
  );
}

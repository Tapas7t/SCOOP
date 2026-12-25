import { type DragEvent, useRef, useState } from 'react';
import { UploadIcon } from '../../components/icons';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ErrorState } from '../../components/ui/EmptyState';
import { Segment, SegmentedControl } from '../../components/ui/SegmentedControl';
import { SelectField } from '../../components/ui/SelectField';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import { toApiError } from '../../lib/api/errors';
import { useActiveAgents } from '../team/api';
import { type useImportCheck, useUploadImport } from './api';
import { checkFile, STEPS } from './checkFile';
import { openQuestions } from './mapping';
import { downloadTemplate } from './template';
import {
  type CheckedRow,
  EXCEL_HINT,
  FIELD_LABEL,
  IMPORT_FIELDS,
  type ImportCheck,
  type ImportField,
  type ImportJob,
  type ImportMapping,
  MAPPING_TARGETS,
  type MappingTarget,
  MAX_UPLOAD_MB,
  TARGET_LABEL,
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
                    : 'bg-gray-200 text-gray-600'
              }`}
            >
              {i + 1}
            </span>
            <span className={state === 'current' ? 'font-medium text-gray-900' : 'text-gray-600'}>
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
    if (!file || progress !== null) return; // one upload at a time, also when dropped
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
        className={`flex flex-col items-center gap-3 rounded-xl border-2 border-dashed p-8 text-center ${
          dragging ? 'border-brand-500 bg-brand-50' : 'border-gray-300 bg-white'
        }`}
      >
        <UploadIcon className="size-8 text-gray-400" />
        <div>
          <p className="text-sm font-medium text-gray-900">Drop a CSV file here, or</p>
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
        <p className="text-xs text-gray-500">
          CSV up to {MAX_UPLOAD_MB} MB and 50,000 rows. The first row must hold the column names.
        </p>
        {progress !== null && (
          <div className="w-full max-w-xs" role="status">
            <div className="h-2 overflow-hidden rounded-full bg-gray-200">
              <div
                className="h-full bg-brand-600"
                style={{ width: `${String(Math.round(progress * 100))}%` }}
              />
            </div>
            <p className="mt-1 text-xs text-gray-500">Uploading and reading the file…</p>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 px-4 py-3">
        <p className="min-w-0 flex-1 basis-64 text-sm text-gray-600">
          <span className="font-medium text-gray-900">Not sure about the format?</span> Start from
          the sample: name, phone, email, city, source and notes. Your own column names work too.
        </p>
        <Button variant="secondary" onClick={downloadTemplate}>
          Download sample CSV
        </Button>
      </div>
      <Alert tone="info">
        <strong>{EXCEL_HINT}.</strong> Only import people who agreed to be contacted, and follow DND
        / telemarketing rules for your business.
      </Alert>
    </div>
  );
}

const TARGET_HINT: Partial<Record<MappingTarget, string>> = {
  name: 'Or map first and last name',
  phone: 'Phone or email is required',
  email: 'Phone or email is required',
};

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
  onChange: (target: MappingTarget, header: string | null) => void;
  onKeepExtra: (value: boolean) => void;
}) {
  const used = new Set(Object.values(mapping).filter((v): v is string => v !== null));
  const unmapped = job.headers.filter((h) => !used.has(h));
  const questions = openQuestions(job, mapping);
  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600">
        We matched the columns we recognised. Check them, and choose a phone or an email column:
        every lead needs one. New leads always start as New; a status column can be kept as an extra
        field.
      </p>
      <div className="grid gap-x-3 gap-y-4 sm:grid-cols-2">
        {MAPPING_TARGETS.map((target) => {
          const question = questions[target];
          return (
            <div key={target}>
              <SelectField
                label={TARGET_LABEL[target]}
                hint={TARGET_HINT[target]}
                value={mapping[target] ?? ''}
                onChange={(e) => {
                  onChange(target, e.target.value === '' ? null : e.target.value);
                }}
              >
                <option value="">Not imported</option>
                {job.headers.map((h) => (
                  <option key={h} value={h} disabled={used.has(h) && mapping[target] !== h}>
                    {h}
                  </option>
                ))}
              </SelectField>
              {question !== undefined && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-amber-200 ring-inset">
                  <span className="min-w-0 break-words">
                    Is <strong>{question}</strong> the {TARGET_LABEL[target].toLowerCase()}?
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={`Use ${question} as ${TARGET_LABEL[target].toLowerCase()}`}
                    onClick={() => {
                      onChange(target, question);
                    }}
                  >
                    Use it
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <label className="flex items-start gap-3 text-sm max-md:min-h-11">
        <input
          type="checkbox"
          className="mt-0.5 size-4"
          checked={keepExtra}
          onChange={(e) => {
            onKeepExtra(e.target.checked);
          }}
        />
        <span>
          <span className="font-medium text-gray-900">Keep the other columns as extra fields</span>
          <span className="block text-gray-500">
            {unmapped.length === 0
              ? 'Every column is mapped.'
              : `${String(unmapped.length)} column${unmapped.length === 1 ? '' : 's'}: ${unmapped
                  .slice(0, 6)
                  .join(', ')}${unmapped.length > 6 ? '…' : ''}`}
          </span>
        </span>
      </label>
    </div>
  );
}

const ROW_BADGE = {
  valid: { tone: 'green', label: 'Valid' },
  invalid: { tone: 'red', label: 'Invalid' },
  duplicate: { tone: 'amber', label: 'Duplicate' },
} as const;

function RowTable({ rows, columns }: { rows: CheckedRow[]; columns: ImportField[] }) {
  return (
    <div className="-mx-6 overflow-x-auto border-y border-gray-100">
      <table className="w-full min-w-[720px] text-left text-sm [&_td:first-child]:pl-6 [&_th:first-child]:pl-6">
        <thead className="bg-gray-50 text-xs font-medium text-gray-500">
          <tr>
            <th className="px-3 py-2">Row</th>
            <th className="px-3 py-2">Check</th>
            {columns.map((f) => (
              <th key={f} className="px-3 py-2">
                {FIELD_LABEL[f]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {rows.map((r) => (
            <tr key={r.row} className="align-top">
              <td className="px-3 py-2 text-gray-500">{r.row}</td>
              <td className="max-w-64 px-3 py-2">
                <Badge tone={ROW_BADGE[r.status].tone}>{ROW_BADGE[r.status].label}</Badge>
                {r.reason !== null && (
                  <span className="mt-1 block text-xs text-gray-700">{r.reason}</span>
                )}
              </td>
              {columns.map((f) => (
                <td
                  key={f}
                  title={r.values[f]}
                  className="max-w-48 truncate px-3 py-2 text-gray-800"
                >
                  {r.values[f]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const number = (n: number) => n.toLocaleString('en-IN');

/** Every row checked with this mapping: totals, the first 20 rows, and the rows with problems. */
export function CheckStep({
  check,
  mapping,
}: {
  check: ReturnType<typeof useImportCheck>;
  mapping: ImportMapping;
}) {
  const [problemsOnly, setProblemsOnly] = useState(false);
  if (check.isError) {
    return <ErrorState error={check.error} onRetry={() => void check.refetch()} />;
  }
  if (check.isPending) return <SkeletonBlock label="Checking every row" rows={5} />;
  const { counts, preview, problems, totalRows, extraColumns } = check.data;
  const problemCount = counts.invalid + counts.duplicatesInFile + counts.duplicatesExisting;
  const named = mapping.name ?? mapping.firstName ?? mapping.lastName;
  const columns = IMPORT_FIELDS.filter((f) => (f === 'name' ? named : mapping[f]) !== null);
  const tiles = [
    { label: 'Valid', value: counts.valid, color: 'text-emerald-700' },
    { label: 'Invalid', value: counts.invalid, color: 'text-red-700' },
    { label: 'Already in Scoop', value: counts.duplicatesExisting, color: 'text-amber-700' },
    { label: 'Repeated in this file', value: counts.duplicatesInFile, color: 'text-amber-700' },
  ];
  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600">
        All {number(totalRows)} rows were checked; nothing is saved yet. Phones and emails are shown
        as they will be stored.
      </p>
      <dl className="grid grid-cols-2 gap-y-4 sm:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.label} className="border-l border-gray-100 py-1 pl-4">
            <dt className="text-xs text-gray-500">{t.label}</dt>
            <dd className={`text-xl font-semibold ${t.value > 0 ? t.color : 'text-gray-900'}`}>
              {number(t.value)}
            </dd>
          </div>
        ))}
      </dl>
      {problemCount > 0 && (
        <SegmentedControl label="Rows shown">
          <Segment
            pressed={!problemsOnly}
            onClick={() => {
              setProblemsOnly(false);
            }}
          >
            First {preview.length} rows
          </Segment>
          <Segment
            pressed={problemsOnly}
            onClick={() => {
              setProblemsOnly(true);
            }}
          >
            Rows with a problem
          </Segment>
        </SegmentedControl>
      )}
      <RowTable rows={problemsOnly && problemCount > 0 ? problems : preview} columns={columns} />
      {problemsOnly && problemCount > problems.length && (
        <p className="text-xs text-gray-500">
          The first {problems.length} of {number(problemCount)}. After the import you can download
          them all with their reasons.
        </p>
      )}
      {extraColumns.dropped.length > 0 && (
        <Alert tone="warning">
          A lead keeps 30 extra fields. These columns will not be imported:{' '}
          {extraColumns.dropped.join(', ')}.
        </Alert>
      )}
    </div>
  );
}

export function OptionsStep({
  job,
  check,
  duplicatePolicy,
  distribution,
  onDuplicatePolicy,
  onDistribution,
}: {
  job: ImportJob;
  check: ImportCheck;
  duplicatePolicy: 'skip' | 'update';
  distribution: string;
  onDuplicatePolicy: (value: 'skip' | 'update') => void;
  onDistribution: (value: string) => void;
}) {
  const agents = useActiveAgents();
  const { counts } = check;
  const mode = distribution === 'auto' || distribution === 'none' ? distribution : 'agent';
  const radio = 'flex gap-3 rounded-lg p-3 ring-1 ring-gray-200 has-checked:ring-brand-500';
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <fieldset className="space-y-3">
        <legend className="mb-2 text-sm font-semibold text-gray-900">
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
            <span className="block text-sm text-gray-600">
              They stay as they are, and are listed in the error report.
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
            <span className="block text-sm text-gray-600">
              Name, city, source and extra fields are updated. Phone, email, status and agent stay
              as they are.
            </span>
          </span>
        </label>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="mb-2 text-sm font-semibold text-gray-900">Who gets the new leads</legend>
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
            <span className="block text-sm text-gray-600">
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
            <span className="block text-sm text-gray-600">Assign later from the Leads page.</span>
          </span>
        </label>
      </fieldset>
      <div className="text-sm text-gray-600 lg:col-span-2">
        <p>
          From <strong className="break-words">{job.fileName}</strong>, {number(job.totalRows)} row
          {job.totalRows === 1 ? '' : 's'}:
        </p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          <li>{number(counts.valid)} will be imported as new leads</li>
          {counts.duplicatesExisting > 0 && (
            <li>
              {number(counts.duplicatesExisting)} already in Scoop will be{' '}
              {duplicatePolicy === 'update' ? 'updated' : 'skipped'}
            </li>
          )}
          {counts.duplicatesInFile > 0 && (
            <li>
              {number(counts.duplicatesInFile)} repeated in this file will be skipped (the first one
              counts)
            </li>
          )}
          {counts.invalid > 0 && <li>{number(counts.invalid)} invalid will be skipped</li>}
        </ul>
      </div>
    </div>
  );
}

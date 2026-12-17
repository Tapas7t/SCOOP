import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Spinner } from '../../components/ui/Spinner';
import { TextField } from '../../components/ui/TextField';
import { toApiError } from '../../lib/api/errors';
import { formatMoney } from '../../lib/format';
import { useAuth } from '../auth/authContext';
import { StatusBadge } from '../leads/components/StatusBadge';
import { STATUS_LABEL } from '../leads/rules';
import type { LeadStatus } from '../leads/types';
import { type ReportSummary, useReportSummary } from './api';
import { FunnelChart } from './FunnelChart';
import { formatRange, isDateKey, matchPreset, PRESETS, presetRange } from './range';

const STATUSES = Object.keys(STATUS_LABEL) as LeadStatus[];

const pct = (v: number | null) => (v === null ? '—' : `${v.toLocaleString('en-IN')}%`);

function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <dt className="text-sm text-slate-500">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">{value}</dd>
      {hint && <dd className="mt-0.5 text-xs text-slate-500">{hint}</dd>}
    </div>
  );
}

function RangePicker({
  range,
  onChange,
}: {
  range: { from: string; to: string };
  onChange: (range: { from: string; to: string }) => void;
}) {
  const active = matchPreset(range);
  const [custom, setCustom] = useState(active === null);
  const [draft, setDraft] = useState(range);
  const [error, setError] = useState<string | null>(null);

  const apply = () => {
    if (!isDateKey(draft.from) || !isDateKey(draft.to)) {
      setError('Pick both dates.');
      return;
    }
    if (draft.from > draft.to) {
      setError('The start date must be on or before the end date.');
      return;
    }
    setError(null);
    onChange(draft);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Date range">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={!custom && active === p.id}
            onClick={() => {
              setCustom(false);
              onChange(presetRange(p.id));
            }}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ${
              !custom && active === p.id
                ? 'bg-brand-600 text-white'
                : 'bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50'
            }`}
          >
            {p.label}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={custom}
          onClick={() => {
            setDraft(range);
            setCustom(true);
          }}
          className={`rounded-full px-3 py-1.5 text-sm font-medium ${
            custom
              ? 'bg-brand-600 text-white'
              : 'bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50'
          }`}
        >
          Custom
        </button>
      </div>
      {custom && (
        <div className="flex flex-wrap items-end gap-3">
          <TextField
            label="From"
            type="date"
            value={draft.from}
            max={draft.to}
            onChange={(e) => {
              setDraft((d) => ({ ...d, from: e.target.value }));
            }}
          />
          <TextField
            label="To"
            type="date"
            value={draft.to}
            min={draft.from}
            onChange={(e) => {
              setDraft((d) => ({ ...d, to: e.target.value }));
            }}
          />
          <Button variant="secondary" onClick={apply}>
            Apply
          </Button>
          {error && (
            <p role="alert" className="w-full text-sm text-red-600">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function AgentName({ agent }: { agent: ReportSummary['agents'][number] }) {
  if (agent.agentId === null) {
    return (
      <Link to="/admin/leads?assignedTo=unassigned" className="text-slate-600 hover:underline">
        Unassigned
      </Link>
    );
  }
  return (
    <span className="flex items-center gap-2">
      {agent.name}
      {agent.status === 'deactivated' && <Badge tone="slate">Deactivated</Badge>}
    </span>
  );
}

function AgentTable({ agents }: { agents: ReportSummary['agents'] }) {
  if (agents.length === 0) {
    return <p className="p-6 text-center text-sm text-slate-500">No agents yet.</p>;
  }
  return (
    <>
      {/* Phones: one card per agent, so conversion shows without scrolling sideways. */}
      <ul className="divide-y divide-slate-100 sm:hidden" aria-label="Agents">
        {agents.map((a) => (
          <li key={a.agentId ?? 'unassigned'} className="px-4 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 font-medium text-slate-900">
                <AgentName agent={a} />
              </span>
              <span className="text-sm font-semibold text-slate-900 tabular-nums">
                {pct(a.conversion)}
                <span className="sr-only"> conversion</span>
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              {a.assigned} assigned · {a.contacted} contacted ·{' '}
              <span className="text-emerald-700">{a.won} won</span> · {a.lost} lost
            </p>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full min-w-[520px] text-left text-sm">
          <thead className="bg-slate-50 text-xs font-medium tracking-wide text-slate-500 uppercase">
            <tr>
              <th scope="col" className="px-4 py-3">
                Agent
              </th>
              <th scope="col" className="px-3 py-3 text-right">
                Assigned
              </th>
              <th scope="col" className="px-3 py-3 text-right">
                Contacted
              </th>
              <th scope="col" className="px-3 py-3 text-right">
                Won
              </th>
              <th scope="col" className="px-3 py-3 text-right">
                Lost
              </th>
              <th scope="col" className="px-4 py-3 text-right">
                Conversion
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {agents.map((a) => (
              <tr key={a.agentId ?? 'unassigned'}>
                <th scope="row" className="px-4 py-3 font-medium text-slate-900">
                  <AgentName agent={a} />
                </th>
                <td className="px-3 py-3 text-right">{a.assigned}</td>
                <td className="px-3 py-3 text-right">{a.contacted}</td>
                <td className="px-3 py-3 text-right text-emerald-700">{a.won}</td>
                <td className="px-3 py-3 text-right">{a.lost}</td>
                <td className="px-4 py-3 text-right font-medium">{pct(a.conversion)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Admin dashboard (PRD REP-1, per-agent part of REP-2). */
export function DashboardPage() {
  const { state } = useAuth();
  const currency = state.status === 'authenticated' ? state.user.tenant.currency : 'INR';
  const [params, setParams] = useSearchParams();
  const from = params.get('from');
  const to = params.get('to');
  const range = isDateKey(from) && isDateKey(to) && from <= to ? { from, to } : presetRange('30d');
  const report = useReportSummary(range);
  const data = report.data;

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Dashboard</h1>
        <p className="text-sm text-slate-600">
          Leads created {formatRange(range)}, and where they are now.
        </p>
      </div>

      <RangePicker
        key={`${range.from}:${range.to}`}
        range={range}
        onChange={(r) => {
          setParams(r, { replace: true });
        }}
      />

      {report.isError && <Alert tone="error">{toApiError(report.error).message}</Alert>}
      {!data ? (
        report.isPending && (
          <div role="status" className="flex justify-center py-12 text-brand-600">
            <Spinner className="size-6" />
            <span className="sr-only">Loading the dashboard</span>
          </div>
        )
      ) : (
        <div
          className={`space-y-6 ${report.isPlaceholderData ? 'opacity-60' : ''}`}
          aria-busy={report.isFetching}
        >
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
              label="Leads"
              value={data.totals.leads.toLocaleString('en-IN')}
              hint={`${data.totals.open.toLocaleString('en-IN')} still open`}
            />
            <StatCard
              label="Won"
              value={data.totals.won.toLocaleString('en-IN')}
              hint={`${pct(data.totals.conversion)} conversion`}
            />
            <StatCard
              label="Won value"
              value={formatMoney(data.totals.wonValue, currency) || formatMoney(0, currency)}
            />
            <StatCard label="Lost" value={data.totals.lost.toLocaleString('en-IN')} />
          </dl>

          <div className="grid gap-6 lg:grid-cols-3">
            <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200 lg:col-span-2">
              <h2 className="mb-3 text-base font-semibold text-slate-900">Funnel</h2>
              {data.totals.leads === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  No leads were created in this period.
                </p>
              ) : (
                <FunnelChart funnel={data.funnel} />
              )}
            </section>
            <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
              <h2 className="mb-3 text-base font-semibold text-slate-900">By status now</h2>
              <ul className="space-y-2">
                {STATUSES.map((s) => (
                  <li key={s} className="flex items-center justify-between text-sm">
                    <StatusBadge status={s} />
                    <span className="font-medium text-slate-900 tabular-nums">
                      {data.byStatus[s]}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <section className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
            <div className="border-b border-slate-100 px-4 py-3">
              <h2 className="text-base font-semibold text-slate-900">Agents</h2>
              <p className="text-xs text-slate-500">
                Conversion = won ÷ assigned, for leads created in this period.
              </p>
            </div>
            <AgentTable agents={data.agents} />
          </section>
        </div>
      )}
    </section>
  );
}

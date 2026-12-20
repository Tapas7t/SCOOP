import { useState } from 'react';
import { Link } from 'react-router';
import { Avatar } from '../../components/ui/Avatar';
import { Badge } from '../../components/ui/Badge';
import { EmptyState } from '../../components/ui/EmptyState';
import { Panel } from '../../components/ui/Panel';
import { TableShell, TD, TH } from '../../components/ui/Table';
import { formatDuration } from '../../lib/format';
import { type Drill, leadsHref, NO_VALUE, type Range } from '../dashboard/drillDown';
import type { AgentRow, ReportSummary } from './api';

const num = (v: number) => v.toLocaleString('en-IN');
const pct = (v: number | null) => (v === null ? '—' : `${v.toLocaleString('en-IN')}%`);

type AgentSortKey =
  'assigned' | 'contacted' | 'won' | 'lost' | 'conversion' | 'medianFirstContactMs' | 'overdue';

function SortButton({
  label,
  active,
  dir,
  onClick,
}: {
  label: string;
  active: boolean;
  dir: 'asc' | 'desc';
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 font-semibold hover:text-gray-900"
    >
      {label}
      {active && <span aria-hidden="true">{dir === 'asc' ? '↑' : '↓'}</span>}
    </button>
  );
}

export function AgentPerformancePanel({ agents, range }: { agents: AgentRow[]; range: Range }) {
  const [sortKey, setSortKey] = useState<AgentSortKey>('won');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const toggleSort = (key: AgentSortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'medianFirstContactMs' ? 'asc' : 'desc');
    }
  };

  const sorted = [...agents].sort((a, b) => {
    const val = (row: AgentRow): number => {
      const v = row[sortKey];
      if (v === null) return sortDir === 'asc' ? Number.MAX_SAFE_INTEGER : -1;
      return v;
    };
    return sortDir === 'asc' ? val(a) - val(b) : val(b) - val(a);
  });

  return (
    <Panel
      title="Agent Performance"
      description="Assigned, contacted, and conversion count leads created in the period; won and lost count leads closed in it."
      bodyClassName=""
    >
      {sorted.length === 0 ? (
        <EmptyState title="No agent data in this period">
          Invite sales agents on the Team page or adjust your filters.
        </EmptyState>
      ) : (
        <>
          <ul className="divide-y divide-gray-100 sm:hidden" aria-label="Agent performance">
            {sorted.map((a) => {
              const agentParam = a.agentId ?? 'unassigned';
              return (
                <li key={agentParam} className="space-y-2 px-5 py-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      {a.agentId ? (
                        <>
                          <Avatar name={a.name} />
                          <Link
                            to={`/admin/team/${a.agentId}`}
                            className="text-sm font-semibold text-gray-900 hover:text-brand-700"
                          >
                            {a.name}
                          </Link>
                        </>
                      ) : (
                        <span className="text-sm font-semibold text-gray-600">Unassigned</span>
                      )}
                      {a.status === 'deactivated' && <Badge tone="slate">Deactivated</Badge>}
                    </div>
                    <span className="text-sm font-semibold text-gray-900 tabular-nums">
                      {pct(a.conversion)}
                    </span>
                  </div>
                  <dl className="grid grid-cols-4 gap-2 text-center text-xs text-gray-500">
                    <div className="rounded bg-gray-50 py-1.5">
                      <dd className="font-semibold text-gray-900 tabular-nums">
                        {num(a.assigned)}
                      </dd>
                      <dt>Assigned</dt>
                    </div>
                    <div className="rounded bg-gray-50 py-1.5">
                      <dd className="font-semibold text-gray-900 tabular-nums">
                        {num(a.contacted)}
                      </dd>
                      <dt>Contacted</dt>
                    </div>
                    <div className="rounded bg-gray-50 py-1.5">
                      <dd className="font-semibold text-status-won-text tabular-nums">
                        {num(a.won)}
                      </dd>
                      <dt>Won</dt>
                    </div>
                    <div className="rounded bg-gray-50 py-1.5">
                      <dd className="font-semibold text-gray-900 tabular-nums">{num(a.lost)}</dd>
                      <dt>Lost</dt>
                    </div>
                  </dl>
                  <div className="flex justify-between text-xs text-gray-500">
                    <span>First contact: {formatDuration(a.medianFirstContactMs)}</span>
                    <span>Overdue now: {num(a.overdue)}</span>
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="hidden sm:block">
            <TableShell minWidth={760} label="Agent performance">
              <thead className="border-b border-gray-100 bg-gray-50/70">
                <tr>
                  <th scope="col" className={TH}>
                    Agent
                  </th>
                  <th scope="col" className={`${TH} text-right`}>
                    <SortButton
                      label="Assigned"
                      active={sortKey === 'assigned'}
                      dir={sortDir}
                      onClick={() => {
                        toggleSort('assigned');
                      }}
                    />
                  </th>
                  <th scope="col" className={`${TH} text-right`}>
                    <SortButton
                      label="Contacted"
                      active={sortKey === 'contacted'}
                      dir={sortDir}
                      onClick={() => {
                        toggleSort('contacted');
                      }}
                    />
                  </th>
                  <th scope="col" className={`${TH} text-right`}>
                    <SortButton
                      label="Won"
                      active={sortKey === 'won'}
                      dir={sortDir}
                      onClick={() => {
                        toggleSort('won');
                      }}
                    />
                  </th>
                  <th scope="col" className={`${TH} text-right`}>
                    <SortButton
                      label="Lost"
                      active={sortKey === 'lost'}
                      dir={sortDir}
                      onClick={() => {
                        toggleSort('lost');
                      }}
                    />
                  </th>
                  <th scope="col" className={`${TH} text-right`}>
                    <SortButton
                      label="Conversion"
                      active={sortKey === 'conversion'}
                      dir={sortDir}
                      onClick={() => {
                        toggleSort('conversion');
                      }}
                    />
                  </th>
                  <th scope="col" className={`${TH} text-right`}>
                    <SortButton
                      label="First contact"
                      active={sortKey === 'medianFirstContactMs'}
                      dir={sortDir}
                      onClick={() => {
                        toggleSort('medianFirstContactMs');
                      }}
                    />
                  </th>
                  <th scope="col" className={`${TH} text-right`}>
                    <SortButton
                      label="Overdue now"
                      active={sortKey === 'overdue'}
                      dir={sortDir}
                      onClick={() => {
                        toggleSort('overdue');
                      }}
                    />
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {sorted.map((a) => {
                  const agentParam = a.agentId ?? 'unassigned';
                  const link = (drill: Drill) => leadsHref(range, { agent: agentParam, ...drill });
                  return (
                    <tr key={agentParam} className="hover:bg-gray-50/60">
                      <th scope="row" className={`${TD} font-normal`}>
                        {a.agentId ? (
                          <span className="flex items-center gap-2.5">
                            <Avatar name={a.name} />
                            <Link
                              to={`/admin/team/${a.agentId}`}
                              className="font-semibold text-gray-900 hover:text-brand-700 hover:underline"
                            >
                              {a.name}
                            </Link>
                            {a.status === 'deactivated' && <Badge tone="slate">Deactivated</Badge>}
                          </span>
                        ) : (
                          <span className="font-medium text-gray-600">Unassigned</span>
                        )}
                      </th>
                      <td className={`${TD} text-right tabular-nums`}>
                        <Link to={link({})} className="hover:text-brand-700 hover:underline">
                          {num(a.assigned)}
                        </Link>
                      </td>
                      <td className={`${TD} text-right tabular-nums`}>
                        <Link
                          to={link({ reached: 'contacted', credit: 'firstContact' })}
                          className="hover:text-brand-700 hover:underline"
                        >
                          {num(a.contacted)}
                        </Link>
                      </td>
                      <td
                        className={`${TD} text-right font-semibold text-status-won-text tabular-nums`}
                      >
                        <Link
                          to={link({ status: 'won', closed: true })}
                          className="hover:underline"
                        >
                          {num(a.won)}
                        </Link>
                      </td>
                      <td className={`${TD} text-right tabular-nums`}>
                        <Link
                          to={link({ status: 'lost', closed: true })}
                          className="hover:text-brand-700 hover:underline"
                        >
                          {num(a.lost)}
                        </Link>
                      </td>
                      <td className={`${TD} text-right font-semibold tabular-nums`}>
                        {pct(a.conversion)}
                      </td>
                      <td className={`${TD} text-right tabular-nums text-gray-700`}>
                        {formatDuration(a.medianFirstContactMs)}
                      </td>
                      <td className={`${TD} text-right tabular-nums`}>
                        {a.overdue > 0 ? (
                          <Link
                            to={`/admin/leads?agent=${agentParam}&flags=overdue`}
                            className="font-semibold text-status-lost-text hover:underline"
                          >
                            {num(a.overdue)}
                          </Link>
                        ) : (
                          <span className="text-gray-400">0</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </TableShell>
          </div>
        </>
      )}
    </Panel>
  );
}

export function SourcePerformancePanel({
  data,
  range,
  agentId,
}: {
  data: ReportSummary;
  range: Range;
  agentId?: string;
}) {
  const maxLeads = Math.max(...data.bySource.map((s) => s.leads), 1);
  const href = (source: string) =>
    leadsHref(range, { source, ...(agentId ? { agent: agentId } : {}) });

  return (
    <Panel
      title="Lead Source Performance"
      description="Volume and won conversion for leads created in this period, grouped by source."
      bodyClassName=""
    >
      {data.bySource.length === 0 ? (
        <EmptyState title="No source data in this period">
          Leads created with a source will appear here.
        </EmptyState>
      ) : (
        <TableShell minWidth={520} label="Lead source performance">
          <thead className="border-b border-gray-100 bg-gray-50/70">
            <tr>
              <th scope="col" className={TH}>
                Source
              </th>
              <th scope="col" className={TH}>
                Share
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Leads
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Won
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Won rate
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {data.bySource.map((src) => {
              const key = src.source ?? NO_VALUE;
              const label = src.source ?? 'No source';
              const rate = src.leads > 0 ? Math.round((src.won / src.leads) * 1000) / 10 : null;
              return (
                <tr key={key} className="hover:bg-gray-50/60">
                  <th scope="row" className={`${TD} font-semibold text-gray-900`}>
                    <Link to={href(key)} className="hover:text-brand-700 hover:underline">
                      {label}
                    </Link>
                  </th>
                  <td className={`${TD} w-40`}>
                    <span
                      className="block h-2 w-full overflow-hidden rounded-full bg-gray-100"
                      aria-hidden="true"
                    >
                      <span
                        className="block h-full rounded-full bg-brand-500"
                        style={{ width: `${String((src.leads / maxLeads) * 100)}%` }}
                      />
                    </span>
                  </td>
                  <td className={`${TD} text-right tabular-nums`}>
                    <Link to={href(key)} className="hover:text-brand-700 hover:underline">
                      {num(src.leads)}
                    </Link>
                  </td>
                  <td
                    className={`${TD} text-right font-semibold text-status-won-text tabular-nums`}
                  >
                    <Link
                      to={leadsHref(range, {
                        source: key,
                        status: 'won',
                        ...(agentId ? { agent: agentId } : {}),
                      })}
                      className="hover:underline"
                    >
                      {num(src.won)}
                    </Link>
                  </td>
                  <td className={`${TD} text-right font-semibold tabular-nums`}>{pct(rate)}</td>
                </tr>
              );
            })}
          </tbody>
        </TableShell>
      )}
    </Panel>
  );
}

export function SlaAndLostPanel({
  data,
  range,
  periodLabel,
  agentId,
}: {
  data: ReportSummary;
  range: Range;
  periodLabel: string;
  agentId?: string;
}) {
  const timedAgents = data.agents
    .filter((a) => a.agentId !== null)
    .sort((a, b) => {
      if (a.medianFirstContactMs === null) return 1;
      if (b.medianFirstContactMs === null) return -1;
      return a.medianFirstContactMs - b.medianFirstContactMs;
    });

  const maxLost = Math.max(...data.byLostReason.map((r) => r.count), 1);

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Panel
        title="First-Contact & Live Queue"
        description="Historical period first-contact speed is separated below from live operational queue flags."
      >
        <div className="space-y-5">
          <div className="space-y-2">
            <p className="text-xs font-semibold tracking-wide text-gray-500 uppercase">
              Live operational status (right now, all open leads)
            </p>
            <div className="grid grid-cols-3 gap-3">
              <Link
                to="/admin/leads?flags=overdue"
                className="rounded-lg border border-gray-100 bg-gray-50 px-3 py-2.5 hover:border-brand-200"
              >
                <p className="text-xs text-gray-500">Overdue now</p>
                <p className="mt-1 text-xl font-bold text-status-lost-text tabular-nums">
                  {num(data.attention.overdue)}
                </p>
              </Link>
              <Link
                to="/admin/leads?flags=stale"
                className="rounded-lg border border-gray-100 bg-gray-50 px-3 py-2.5 hover:border-brand-200"
              >
                <p className="text-xs text-gray-500">Stale now</p>
                <p className="mt-1 text-xl font-bold text-accent-700 tabular-nums">
                  {num(data.attention.stale)}
                </p>
              </Link>
              <Link
                to="/admin/leads?agent=unassigned"
                className="rounded-lg border border-gray-100 bg-gray-50 px-3 py-2.5 hover:border-brand-200"
              >
                <p className="text-xs text-gray-500">Needs agent</p>
                <p className="mt-1 text-xl font-bold text-gray-900 tabular-nums">
                  {num(data.attention.needsAssignment)}
                </p>
              </Link>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold tracking-wide text-gray-500 uppercase">
              Historical first-contact speed ({periodLabel})
            </p>
            {timedAgents.length === 0 ? (
              <p className="text-sm text-gray-500">No agent first-contact metrics recorded yet.</p>
            ) : (
              <ul className="divide-y divide-gray-100" aria-label="Median first contact by agent">
                {timedAgents.map((a) => (
                  <li
                    key={a.agentId ?? a.name}
                    className="flex items-center justify-between py-2 text-sm"
                  >
                    <span className="font-medium text-gray-800">{a.name}</span>
                    <span className="font-semibold text-gray-900 tabular-nums">
                      {formatDuration(a.medianFirstContactMs)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Panel>

      <Panel
        title="Lost Reasons"
        description="Leads closed as Lost during this period, grouped by reason."
      >
        {data.byLostReason.length === 0 ? (
          <EmptyState title="No lost leads in this period">
            Closed-lost reasons for this period will appear here.
          </EmptyState>
        ) : (
          <ul className="-mx-2 space-y-1" aria-label="Lost reasons">
            {data.byLostReason.map((r) => {
              const key = r.reason ?? NO_VALUE;
              const label = r.reason ?? 'No reason given';
              const to = leadsHref(range, {
                status: 'lost',
                lostReason: key,
                closed: true,
                ...(agentId ? { agent: agentId } : {}),
              });
              return (
                <li key={key}>
                  <Link
                    to={to}
                    className="group grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-gray-50"
                  >
                    <span className="truncate text-sm text-gray-700 group-hover:text-brand-700">
                      {label}
                    </span>
                    <span
                      className="h-2 overflow-hidden rounded-full bg-gray-100"
                      aria-hidden="true"
                    >
                      <span
                        className="block h-full rounded-full bg-status-lost"
                        style={{ width: `${String((r.count / maxLost) * 100)}%` }}
                      />
                    </span>
                    <span className="min-w-10 text-right text-sm font-semibold text-gray-900 tabular-nums">
                      {num(r.count)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </div>
  );
}

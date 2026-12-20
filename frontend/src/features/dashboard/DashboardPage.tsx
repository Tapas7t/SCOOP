import { Link } from 'react-router';
import { Avatar } from '../../components/ui/Avatar';
import { Badge } from '../../components/ui/Badge';
import { EmptyState, ErrorState } from '../../components/ui/EmptyState';
import { PageHeader, Panel } from '../../components/ui/Panel';
import { TableShell, TD, TH } from '../../components/ui/Table';
import { formatRange } from '../../lib/dateRange';
import { formatDuration } from '../../lib/format';
import { useAuth } from '../auth/authContext';
import { type AgentRow, useReportSummary } from './api';
import { AttentionPanel } from './AttentionPanel';
import { Breakdowns } from './Breakdowns';
import { type Drill, leadsHref, type Range, useRangeParam } from './drillDown';
import { DateRangeControl, PipelinePanel, ReportSkeleton, SummaryStrip } from './ReportParts';

const num = (v: number) => v.toLocaleString('en-IN');
const pct = (v: number | null) => (v === null ? '—' : `${v.toLocaleString('en-IN')}%`);

function Num({ to, value, label }: { to: string; value: number; label: string }) {
  return (
    <Link
      to={to}
      aria-label={label}
      className="rounded tabular-nums decoration-brand-300 decoration-2 underline-offset-4 hover:text-brand-700 hover:underline"
    >
      {value.toLocaleString('en-IN')}
    </Link>
  );
}

function ConversionBar({ value }: { value: number | null }) {
  return (
    <span className="flex items-center justify-end gap-2">
      <span
        className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-gray-100 md:block"
        aria-hidden="true"
      >
        <span
          className="block h-full rounded-full bg-status-won"
          style={{ width: `${String(Math.min(value ?? 0, 100))}%` }}
        />
      </span>
      <span className="w-12 text-right font-semibold tabular-nums">{pct(value)}</span>
    </span>
  );
}

function AgentName({ agent }: { agent: AgentRow }) {
  if (agent.agentId === null) {
    return (
      <span className="flex items-center gap-3 text-gray-600">
        <span
          aria-hidden="true"
          className="grid size-8 place-items-center rounded-full border border-dashed border-gray-300 text-xs"
        >
          —
        </span>
        Unassigned
      </span>
    );
  }
  return (
    <span className="flex items-center gap-3">
      <Avatar name={agent.name} />
      <Link
        to={`/admin/team/${agent.agentId}`}
        className="font-semibold text-gray-900 hover:text-brand-700 hover:underline"
      >
        {agent.name}
      </Link>
      {agent.status === 'deactivated' && <Badge tone="slate">Deactivated</Badge>}
    </span>
  );
}

function AgentsPanel({ agents, range }: { agents: AgentRow[]; range: Range }) {
  const cells = (a: AgentRow) => {
    const agent = a.agentId ?? 'unassigned';
    const link = (drill: Drill) => leadsHref(range, { agent, ...drill });
    const who = a.name;
    return {
      assigned: (
        <Num to={link({})} value={a.assigned} label={`${who}: ${String(a.assigned)} assigned`} />
      ),
      contacted: (
        <Num
          to={link({ reached: 'contacted', credit: 'firstContact' })}
          value={a.contacted}
          label={`${who}: ${String(a.contacted)} contacted`}
        />
      ),
      won: (
        <Num
          to={link({ status: 'won', closed: true })}
          value={a.won}
          label={`${who}: ${String(a.won)} won`}
        />
      ),
      lost: (
        <Num
          to={link({ status: 'lost', closed: true })}
          value={a.lost}
          label={`${who}: ${String(a.lost)} lost`}
        />
      ),
      conversion: (
        <Link
          to={link({ status: 'won' })}
          aria-label={`${who}: ${pct(a.conversion)} conversion`}
          className="block rounded hover:text-brand-700"
        >
          <ConversionBar value={a.conversion} />
        </Link>
      ),
      firstContact: (
        <span
          className="tabular-nums text-gray-700"
          aria-label={`${who}: median first contact ${formatDuration(a.medianFirstContactMs)}`}
          title={
            a.medianFirstContactNotMeasured
              ? `Working hours. ${String(a.medianFirstContactNotMeasured)} older first contact${a.medianFirstContactNotMeasured === 1 ? '' : 's'} without a recorded time not included.`
              : 'Working hours from assignment to first contact.'
          }
        >
          {formatDuration(a.medianFirstContactMs)}
        </span>
      ),
      overdue:
        a.overdue > 0 ? (
          <Link
            to={`/admin/leads?agent=${agent}&flags=overdue`}
            aria-label={`${who}: ${String(a.overdue)} overdue now. Show these leads`}
            className="rounded font-semibold text-status-lost-text tabular-nums hover:underline"
          >
            {num(a.overdue)}
          </Link>
        ) : (
          <span className="text-gray-400 tabular-nums">0</span>
        ),
    };
  };
  return (
    <Panel
      title="Agents"
      description="Assigned, contacted and conversion count leads created in the period; won and lost count leads closed in it. First contact is the median time from assignment to the first call or message. Overdue is right now."
      bodyClassName=""
    >
      {agents.length === 0 ? (
        <EmptyState title="No agents yet">
          Invite agents from the Team page to start sharing leads.
        </EmptyState>
      ) : (
        <>
          {/* Phones: one row per agent, numbers underneath. */}
          <ul className="divide-y divide-gray-100 sm:hidden" aria-label="Agents">
            {agents.map((a) => {
              const c = cells(a);
              return (
                <li key={a.agentId ?? 'unassigned'} className="space-y-2 px-6 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <AgentName agent={a} />
                    {c.conversion}
                  </div>
                  <dl className="grid grid-cols-4 gap-2 text-center text-xs text-gray-500">
                    {(['assigned', 'contacted', 'won', 'lost'] as const).map((k) => (
                      <div key={k} className="rounded-lg bg-gray-50 py-1.5">
                        <dd className="text-base font-semibold text-gray-900">{c[k]}</dd>
                        <dt className="capitalize">{k}</dt>
                      </div>
                    ))}
                  </dl>
                  <p className="flex justify-between text-xs text-gray-500">
                    <span>First contact {c.firstContact}</span>
                    <span>Overdue now {c.overdue}</span>
                  </p>
                </li>
              );
            })}
          </ul>
          <div className="hidden sm:block">
            <TableShell minWidth={760} label="Agents">
              <thead className="border-b border-gray-100 bg-gray-50/70">
                <tr>
                  <th scope="col" className={TH}>
                    Agent
                  </th>
                  <th scope="col" className={`${TH} text-right`}>
                    Assigned
                  </th>
                  <th scope="col" className={`${TH} text-right`}>
                    Contacted
                  </th>
                  <th scope="col" className={`${TH} text-right`}>
                    Won
                  </th>
                  <th scope="col" className={`${TH} text-right`}>
                    Lost
                  </th>
                  <th scope="col" className={`${TH} text-right`}>
                    Conversion
                  </th>
                  <th scope="col" className={`${TH} text-right`}>
                    First contact
                  </th>
                  <th scope="col" className={`${TH} text-right`}>
                    Overdue now
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {agents.map((a) => {
                  const c = cells(a);
                  return (
                    <tr key={a.agentId ?? 'unassigned'} className="hover:bg-gray-50/60">
                      <th scope="row" className={`${TD} font-normal`}>
                        <AgentName agent={a} />
                      </th>
                      <td className={`${TD} text-right`}>{c.assigned}</td>
                      <td className={`${TD} text-right`}>{c.contacted}</td>
                      <td className={`${TD} text-right text-status-won-text`}>{c.won}</td>
                      <td className={`${TD} text-right`}>{c.lost}</td>
                      <td className={`${TD} text-right`}>{c.conversion}</td>
                      <td className={`${TD} text-right`}>{c.firstContact}</td>
                      <td className={`${TD} text-right`}>{c.overdue}</td>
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

/** Admin dashboard (PRD REP-1, per-agent part of REP-2). Every number drills into Leads. */
export function DashboardPage() {
  const { state } = useAuth();
  const currency = state.status === 'authenticated' ? state.user.tenant.currency : 'INR';
  const [range, setRange] = useRangeParam();
  const report = useReportSummary(range);
  const data = report.data;

  return (
    <section className="space-y-6">
      <PageHeader
        title="Dashboard"
        description={`Leads created ${formatRange(range)}, and where they are now.`}
        actions={<DateRangeControl range={range} onChange={setRange} />}
      />

      {!data ? (
        report.isError ? (
          <Panel>
            <ErrorState error={report.error} onRetry={() => void report.refetch()} />
          </Panel>
        ) : (
          <ReportSkeleton />
        )
      ) : (
        <div
          className={`space-y-6 transition-opacity ${report.isPlaceholderData ? 'opacity-60' : ''}`}
          aria-busy={report.isFetching}
        >
          <AttentionPanel attention={data.attention} />
          <SummaryStrip data={data} range={range} currency={currency} />
          <PipelinePanel data={data} range={range} />
          <AgentsPanel agents={data.agents} range={range} />
          <Breakdowns data={data} range={range} />
        </div>
      )}
    </section>
  );
}

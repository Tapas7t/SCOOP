import { Link } from 'react-router';
import { Panel } from '../../components/ui/Panel';
import type { ReportSummary } from './api';
import { type Drill, leadsHref, NO_VALUE, type Range } from './drillDown';

const num = (v: number) => v.toLocaleString('en-IN');

interface Row {
  key: string;
  label: string;
  value: number;
  note?: string;
  to: string;
}

/** Horizontal bars, longest first; each row opens the matching leads. */
function BarList({ rows, label, tone }: { rows: Row[]; label: string; tone: string }) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="-mx-2 space-y-1" aria-label={label}>
      {rows.map((r) => (
        <li key={r.key}>
          <Link
            to={r.to}
            aria-label={`${r.label}: ${num(r.value)}${r.note ? `, ${r.note}` : ''}. Show these leads`}
            className="group grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-gray-50 sm:grid-cols-[minmax(0,12rem)_1fr_auto]"
          >
            <span className="truncate text-sm text-gray-700 group-hover:text-brand-700">
              {r.label}
            </span>
            <span className="h-2 overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
              <span
                className={`block h-full rounded-full ${tone}`}
                style={{ width: `${String((r.value / max) * 100)}%` }}
              />
            </span>
            <span className="min-w-16 text-right text-sm font-semibold text-gray-900 tabular-nums">
              {num(r.value)}
              {r.note && <span className="ml-1 font-normal text-gray-500">{r.note}</span>}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** PRD REP-3: where leads come from (created in the period) and why they're lost (closed in it). */
export function Breakdowns({
  data,
  range,
  agent,
}: {
  data: ReportSummary;
  range: Range;
  agent?: string;
}) {
  const href = (drill: Drill) => leadsHref(range, { ...drill, ...(agent ? { agent } : {}) });
  const sources: Row[] = data.bySource.map((s) => ({
    key: s.source ?? NO_VALUE,
    label: s.source ?? 'No source',
    value: s.leads,
    note: s.won > 0 ? `· ${num(s.won)} won` : undefined,
    to: href({ source: s.source ?? NO_VALUE }),
  }));
  const reasons: Row[] = data.byLostReason.map((r) => ({
    key: r.reason ?? NO_VALUE,
    label: r.reason ?? 'No reason given',
    value: r.count,
    to: href({ status: 'lost', lostReason: r.reason ?? NO_VALUE, closed: true }),
  }));
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Panel
        title="Lead sources"
        description="Leads created in the period, by where they came from."
      >
        {sources.length === 0 ? (
          <p className="text-sm text-gray-500">No leads in this period.</p>
        ) : (
          <BarList rows={sources} label="Lead sources" tone="bg-brand-500" />
        )}
      </Panel>
      <Panel title="Lost reasons" description="Leads lost in the period, by the reason given.">
        {reasons.length === 0 ? (
          <p className="text-sm text-gray-500">No leads lost in this period.</p>
        ) : (
          <BarList rows={reasons} label="Lost reasons" tone="bg-status-lost" />
        )}
      </Panel>
    </div>
  );
}

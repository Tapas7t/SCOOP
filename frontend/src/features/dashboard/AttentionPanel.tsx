import { Link } from 'react-router';
import { CheckCircleIcon } from '../../components/icons';
import { Panel } from '../../components/ui/Panel';
import type { ReportSummary } from './api';

const ITEMS = [
  {
    key: 'overdue',
    label: 'Overdue',
    text: 'Not contacted in time',
    href: '/admin/leads?flags=overdue',
    dot: 'bg-red-500',
  },
  {
    key: 'stale',
    label: 'Stale',
    text: 'No activity for days',
    href: '/admin/leads?flags=stale',
    dot: 'bg-amber-500',
  },
  {
    key: 'needsAssignment',
    label: 'Need an agent',
    text: 'Nobody could take them',
    href: '/admin/leads?flags=needsAssignment',
    dot: 'bg-gray-400',
  },
] as const;

/** Leads to act on now (not limited to the date range), each a link to the filtered list. */
export function AttentionPanel({ attention }: { attention: ReportSummary['attention'] }) {
  const total = attention.overdue + attention.stale + attention.needsAssignment;
  return (
    <Panel title="Needs attention" description="Right now, across all dates.">
      {total === 0 ? (
        <p className="flex items-center gap-2 text-sm text-gray-600">
          <CheckCircleIcon className="size-5 text-status-won" />
          All caught up: every lead is on time and has an agent.
        </p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-3">
          {ITEMS.map((item) => {
            const count = attention[item.key];
            return (
              <li key={item.key}>
                <Link
                  to={item.href}
                  aria-label={`${String(count)} ${item.label.toLowerCase()}: show these leads`}
                  className={`group flex h-full items-center gap-3 rounded-lg border p-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${
                    count > 0
                      ? 'border-gray-200 bg-white hover:border-brand-300 hover:bg-brand-50/40'
                      : 'border-dashed border-gray-200 bg-gray-50 text-gray-500'
                  }`}
                >
                  <span
                    className={`text-3xl font-bold tabular-nums ${count > 0 ? 'text-gray-900' : 'text-gray-400'}`}
                  >
                    {count.toLocaleString('en-IN')}
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
                      <span aria-hidden="true" className={`size-2 rounded-full ${item.dot}`} />
                      {item.label}
                    </span>
                    <span className="block text-xs text-gray-500">{item.text}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

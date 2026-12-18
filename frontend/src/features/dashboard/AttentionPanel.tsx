import { Link } from 'react-router';
import { CheckCircleIcon } from '../../components/icons';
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

/**
 * Leads to act on now (not limited to the date range). One panel: title on the left, then the
 * three counts as plain columns split by hairlines (like the summary strip), each a link to the
 * filtered list. Stacks to rows on phones.
 */
export function AttentionPanel({ attention }: { attention: ReportSummary['attention'] }) {
  const total = attention.overdue + attention.stale + attention.needsAssignment;
  return (
    <section
      aria-labelledby="attention-title"
      className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-panel lg:flex"
    >
      <div className="px-6 pt-6 lg:w-64 lg:shrink-0 lg:pb-6">
        <h2 id="attention-title" className="text-base font-semibold text-gray-900">
          Needs attention
        </h2>
        <p className="mt-1 text-sm text-gray-500">Right now, across all dates.</p>
      </div>
      {total === 0 ? (
        <p className="flex items-center gap-2 px-6 pt-4 pb-6 text-sm text-gray-600 lg:flex-1 lg:border-l lg:border-gray-100 lg:pt-6">
          <CheckCircleIcon className="size-5 text-status-won" />
          All caught up: every lead is on time and has an agent.
        </p>
      ) : (
        <ul className="mt-4 grid border-t border-gray-100 max-sm:divide-y max-sm:divide-gray-100 sm:grid-cols-3 lg:mt-0 lg:flex-1 lg:border-t-0">
          {ITEMS.map((item) => {
            const count = attention[item.key];
            return (
              <li key={item.key} className="border-gray-100 sm:not-first:border-l lg:border-l">
                <Link
                  to={item.href}
                  aria-label={`${String(count)} ${item.label.toLowerCase()}: show these leads`}
                  className="flex h-full items-center gap-3 px-6 py-4 transition-colors duration-150 hover:bg-brand-50/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600 lg:py-6"
                >
                  <span
                    className={`text-3xl font-bold tabular-nums ${count > 0 ? 'text-gray-900' : 'text-gray-400'}`}
                  >
                    {count.toLocaleString('en-IN')}
                  </span>
                  <span className="min-w-0">
                    <span
                      className={`flex items-center gap-1.5 text-sm font-semibold ${count > 0 ? 'text-gray-900' : 'text-gray-500'}`}
                    >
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
    </section>
  );
}

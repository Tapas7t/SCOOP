import { Link } from 'react-router';
import { ClockIcon } from '../../components/icons';
import { Badge } from '../../components/ui/Badge';
import { EmptyState, ErrorState } from '../../components/ui/EmptyState';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import { formatDateTime, formatPhone, formatRelative } from '../../lib/format';
import { useFollowUps } from './api';

/** Agent "Follow-ups due" (PRD FUP-2): due by end of today, soonest first, overdue in red. */
export function DueFollowUpsList() {
  const followUps = useFollowUps({ when: 'today', limit: 100 });

  if (followUps.isPending) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-4">
        <SkeletonBlock label="Loading follow-ups" rows={4} />
      </div>
    );
  }
  if (followUps.isError) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white">
        <ErrorState error={followUps.error} onRetry={() => void followUps.refetch()} />
      </div>
    );
  }

  const items = followUps.data.data;
  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white">
        <EmptyState title="No follow-ups due today" icon={<ClockIcon />}>
          When you schedule a follow-up on a lead, it shows here on the day it's due.
        </EmptyState>
      </div>
    );
  }
  const overdue = items.filter((f) => f.overdue).length;
  return (
    <>
      <p className="text-xs text-gray-500">
        {items.length} due today{overdue > 0 ? ` · ${String(overdue)} overdue` : ''}
      </p>
      <ul className="space-y-2">
        {items.map((f) => (
          <li key={f.id}>
            <Link
              to={`/agent/leads/${f.leadId}`}
              className={`block rounded-xl border bg-white p-4 shadow-panel hover:border-brand-300 ${
                f.overdue
                  ? 'border-l-4 border-status-lost/40 border-l-status-lost'
                  : 'border-gray-200'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-gray-900">{f.lead?.name ?? 'Lead'}</p>
                  {f.lead?.phoneE164 && (
                    <p className="truncate text-sm text-gray-500">
                      {formatPhone(f.lead.phoneE164)}
                    </p>
                  )}
                </div>
                {f.overdue ? <Badge tone="red">Overdue</Badge> : <Badge tone="amber">Due</Badge>}
              </div>
              <p
                className={`mt-2 flex items-center gap-1.5 text-sm ${f.overdue ? 'font-medium text-status-lost-text' : 'text-gray-700'}`}
              >
                <ClockIcon className="size-4" />
                <time dateTime={f.dueAt} title={formatDateTime(f.dueAt)}>
                  {formatRelative(f.dueAt)}
                </time>
              </p>
              {f.note && <p className="mt-1 line-clamp-2 text-sm text-gray-600">{f.note}</p>}
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

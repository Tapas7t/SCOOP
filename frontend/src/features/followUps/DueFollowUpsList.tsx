import { Link } from 'react-router';
import { ClockIcon } from '../../components/icons';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Spinner } from '../../components/ui/Spinner';
import { toApiError } from '../../lib/api/errors';
import { formatDateTime, formatPhone, formatRelative } from '../../lib/format';
import { useFollowUps } from './api';

/** Agent "Follow-ups due" (PRD FUP-2): due by end of today, soonest first, overdue in red. */
export function DueFollowUpsList() {
  const followUps = useFollowUps({ when: 'today', limit: 100 });

  if (followUps.isPending) {
    return (
      <div role="status" className="flex justify-center py-12 text-brand-600">
        <Spinner className="size-6" />
        <span className="sr-only">Loading follow-ups</span>
      </div>
    );
  }
  if (followUps.isError) return <Alert tone="error">{toApiError(followUps.error).message}</Alert>;

  const items = followUps.data.data;
  if (items.length === 0) {
    return (
      <p className="rounded-2xl bg-white p-8 text-center text-sm text-slate-600 ring-1 ring-slate-200">
        No follow-ups due today.
      </p>
    );
  }
  const overdue = items.filter((f) => f.overdue).length;
  return (
    <>
      <p className="text-xs text-slate-500">
        {items.length} due today{overdue > 0 ? ` · ${String(overdue)} overdue` : ''}
      </p>
      <ul className="space-y-2">
        {items.map((f) => (
          <li key={f.id}>
            <Link
              to={`/agent/leads/${f.leadId}`}
              className={`block rounded-2xl bg-white p-4 shadow-sm ring-1 hover:ring-brand-300 ${
                f.overdue ? 'border-l-4 border-red-500 ring-red-200' : 'ring-slate-200'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-900">{f.lead?.name ?? 'Lead'}</p>
                  {f.lead?.phoneE164 && (
                    <p className="truncate text-sm text-slate-500">
                      {formatPhone(f.lead.phoneE164)}
                    </p>
                  )}
                </div>
                {f.overdue ? <Badge tone="red">Overdue</Badge> : <Badge tone="amber">Due</Badge>}
              </div>
              <p
                className={`mt-2 flex items-center gap-1.5 text-sm ${f.overdue ? 'font-medium text-red-700' : 'text-slate-700'}`}
              >
                <ClockIcon className="size-4" />
                <time dateTime={f.dueAt} title={formatDateTime(f.dueAt)}>
                  {formatRelative(f.dueAt)}
                </time>
              </p>
              {f.note && <p className="mt-1 line-clamp-2 text-sm text-slate-600">{f.note}</p>}
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

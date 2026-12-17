import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { Spinner } from '../../../components/ui/Spinner';
import { toApiError } from '../../../lib/api/errors';
import { formatDateTime, formatRelative } from '../../../lib/format';
import { useActivities } from '../api';
import { describeActivity } from '../describeActivity';

export function LeadTimeline({ leadId, currency }: { leadId: string; currency: string }) {
  const activities = useActivities(leadId);

  if (activities.isPending) {
    return (
      <div role="status" className="flex justify-center py-6 text-brand-600">
        <Spinner />
        <span className="sr-only">Loading timeline</span>
      </div>
    );
  }
  if (activities.isError) return <Alert tone="error">{toApiError(activities.error).message}</Alert>;

  const items = activities.data.pages.flatMap((page) => page.data);
  return (
    <div className="space-y-3">
      <ol className="space-y-4">
        {items.map((a) => {
          const note = typeof a.payload.note === 'string' ? a.payload.note : '';
          return (
            <li key={a.id} className="relative border-l-2 border-slate-200 pl-4">
              <span
                aria-hidden="true"
                className={`absolute top-1.5 -left-[5px] size-2 rounded-full ${
                  a.type === 'call' || a.type === 'whatsapp' ? 'bg-brand-500' : 'bg-slate-300'
                }`}
              />
              <p className="text-sm text-slate-900">{describeActivity(a, currency)}</p>
              {note && (
                <p className="mt-1 rounded-lg bg-slate-50 px-3 py-2 text-sm whitespace-pre-wrap text-slate-700">
                  {note}
                </p>
              )}
              <time
                dateTime={a.createdAt}
                title={formatDateTime(a.createdAt)}
                className="text-xs text-slate-500"
              >
                {formatRelative(a.createdAt)}
              </time>
            </li>
          );
        })}
      </ol>
      {activities.hasNextPage && (
        <Button
          variant="secondary"
          fullWidth
          loading={activities.isFetchingNextPage}
          onClick={() => void activities.fetchNextPage()}
        >
          Show older
        </Button>
      )}
    </div>
  );
}

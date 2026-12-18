import { Link, useSearchParams } from 'react-router';
import { BellIcon, ReadAllIcon } from '../../components/icons';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState, ErrorState } from '../../components/ui/EmptyState';
import { Pagination } from '../../components/ui/Pagination';
import { PageHeader } from '../../components/ui/Panel';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import { Tabs } from '../../components/ui/Tabs';
import { formatDateTime, formatRelative } from '../../lib/format';
import { useAuth } from '../auth/authContext';
import { type AppNotification, useMarkRead, useNotificationPage } from './api';
import { notificationHref, TYPE_LABEL } from './target';

type Filter = 'all' | 'unread';

const TONE = {
  follow_up_due: 'blue',
  no_eligible_agent: 'amber',
  import_finished: 'slate',
  lead_overdue: 'red',
  lead_stale: 'amber',
  lead_assigned: 'blue',
} as const;

function Row({
  n,
  role,
  onRead,
}: {
  n: AppNotification;
  role: 'admin' | 'agent';
  onRead: (id: string) => void;
}) {
  const href = notificationHref(n, role);
  const unread = n.readAt === null;
  const title = (
    <>
      {n.title}
      {unread && <span className="sr-only"> (unread)</span>}
    </>
  );
  return (
    <li className={`flex gap-3 px-4 py-4 md:px-5 ${unread ? 'bg-brand-50/40' : ''}`}>
      <span
        aria-hidden="true"
        className={`mt-2 size-2 shrink-0 rounded-full ${unread ? 'bg-brand-600' : 'bg-transparent'}`}
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={TONE[n.type]}>{TYPE_LABEL[n.type]}</Badge>
          <time
            dateTime={n.createdAt}
            title={formatDateTime(n.createdAt)}
            className="text-xs text-gray-500"
          >
            {formatRelative(n.createdAt)}
          </time>
        </div>
        <p
          className={`mt-1 text-sm ${unread ? 'font-semibold text-gray-900' : 'font-medium text-gray-800'}`}
        >
          {href ? (
            <Link
              to={href}
              onClick={() => {
                if (unread) onRead(n.id);
              }}
              className="rounded hover:text-brand-700 hover:underline"
            >
              {title}
            </Link>
          ) : (
            title
          )}
        </p>
        {n.body && <p className="mt-0.5 text-sm text-gray-600">{n.body}</p>}
      </div>
      {unread && (
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0 self-start"
          aria-label={`Mark read: ${n.title}`}
          onClick={() => {
            onRead(n.id);
          }}
        >
          Mark read
        </Button>
      )}
    </li>
  );
}

/** Every notification for the signed-in person, newest first (bell → "See all"). */
export function NotificationsPage() {
  const { state } = useAuth();
  const role = state.status === 'authenticated' ? state.user.role : 'agent';
  const [params, setParams] = useSearchParams();
  const filter: Filter = params.get('filter') === 'unread' ? 'unread' : 'all';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const query = useNotificationPage({ page, unread: filter === 'unread' });
  const markRead = useMarkRead();
  const unread = query.data?.unreadCount ?? 0;
  const items = query.data?.data ?? [];
  const pagination = query.data?.pagination;

  const go = (next: { filter?: Filter; page?: number }) => {
    const f = next.filter ?? filter;
    const p = next.page ?? 1;
    setParams(
      { ...(f === 'unread' ? { filter: 'unread' } : {}), ...(p > 1 ? { page: String(p) } : {}) },
      { replace: true },
    );
  };

  return (
    <section aria-labelledby="notifications-title" className="space-y-6">
      <PageHeader
        title={<span id="notifications-title">Notifications</span>}
        description={
          role === 'admin'
            ? 'Follow-up reminders, finished imports and leads waiting for an agent.'
            : 'Follow-up reminders for your leads.'
        }
        actions={
          unread > 0 && (
            <Button
              variant="secondary"
              loading={markRead.isPending}
              onClick={() => {
                markRead.mutate({ all: true });
              }}
            >
              <ReadAllIcon className="size-4" />
              Mark all read
            </Button>
          )
        }
      />
      <Tabs<Filter>
        label="Show"
        value={filter}
        onChange={(id) => {
          go({ filter: id });
        }}
        tabs={[
          { id: 'all', label: 'All' },
          { id: 'unread', label: 'Unread', count: unread },
        ]}
      />
      <div
        role="tabpanel"
        aria-label={filter === 'unread' ? 'Unread' : 'All'}
        className="rounded-xl border border-gray-200 bg-white shadow-panel"
      >
        {query.isPending ? (
          <div className="p-4 md:p-5">
            <SkeletonBlock label="Loading notifications" rows={5} />
          </div>
        ) : query.isError ? (
          <ErrorState
            error={query.error}
            onRetry={() => {
              void query.refetch();
            }}
          />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<BellIcon />}
            title={filter === 'unread' ? 'Nothing unread' : 'No notifications yet'}
          >
            {filter === 'unread'
              ? "You're all caught up."
              : 'Follow-up reminders and other updates will show up here.'}
          </EmptyState>
        ) : (
          <ul aria-label="Notifications" className="divide-y divide-gray-100">
            {items.map((n) => (
              <Row
                key={n.id}
                n={n}
                role={role}
                onRead={(id) => {
                  markRead.mutate({ ids: [id] });
                }}
              />
            ))}
          </ul>
        )}
      </div>
      {pagination && (
        <Pagination
          page={pagination.page}
          totalPages={pagination.totalPages}
          total={pagination.total}
          onPage={(p) => {
            go({ page: p });
          }}
        />
      )}
    </section>
  );
}

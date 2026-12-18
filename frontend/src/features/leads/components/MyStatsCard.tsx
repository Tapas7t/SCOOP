// The agent's own numbers at the top of My leads (PRD REP-5). The server counts them on the
// business's calendar, so "today" and "this month" match the admin's dashboard.
import { Link } from 'react-router';
import { formatMoney } from '../../../lib/format';
import { useAuth } from '../../auth/authContext';
import { useDealValue } from '../../auth/useDealValue';
import { useMyStats } from '../../dashboard/api';
import { CallIcon, FollowUpIcon, WonIcon } from '../../../components/icons';

export function MyStatsCard() {
  const stats = useMyStats();
  const { state } = useAuth();
  const currency = state.status === 'authenticated' ? state.user.tenant.currency : 'INR';
  const dealValue = useDealValue();
  // Quietly absent while loading or if it fails: the lead list below is what matters.
  if (!stats.data) {
    return stats.isPending ? (
      <div aria-hidden="true" className="h-[76px] animate-pulse rounded-xl bg-gray-100" />
    ) : null;
  }
  const s = stats.data;
  const items = [
    { label: "Today's calls", value: s.callsToday, to: null, icon: CallIcon },
    {
      label: 'Follow-ups due',
      value: s.followUpsDue,
      to: '/agent/follow-ups',
      alert: s.followUpsDue > 0,
      icon: FollowUpIcon,
    },
    {
      label: 'Won this month',
      value: s.wonThisMonth,
      to: null,
      icon: WonIcon,
      note:
        dealValue.enabled && s.wonValueThisMonth > 0
          ? formatMoney(s.wonValueThisMonth, currency)
          : undefined,
    },
  ];
  return (
    <section aria-label="My stats">
      <ul className="grid grid-cols-3 divide-x divide-gray-100 rounded-xl border border-gray-200 bg-white shadow-panel">
        {items.map((item) => {
          const body = (
            <>
              <span
                className={`text-2xl font-bold tabular-nums ${item.alert ? 'text-accent-700' : 'text-gray-900'}`}
              >
                {item.value.toLocaleString('en-IN')}
              </span>
              <span className="mt-0.5 flex items-center gap-1 text-xs font-medium text-gray-500">
                <item.icon className="size-3.5 shrink-0" />
                {item.label}
              </span>
              {item.note && (
                <span className="truncate text-xs font-semibold text-status-won-text">
                  {item.note}
                </span>
              )}
            </>
          );
          return (
            <li key={item.label} className="flex min-w-0 flex-col">
              {item.to ? (
                <Link
                  to={item.to}
                  aria-label={`${String(item.value)} ${item.label}`}
                  className="flex min-h-[76px] flex-col justify-center rounded-xl px-3 py-3 hover:bg-gray-50"
                >
                  {body}
                </Link>
              ) : (
                <div className="flex min-h-[76px] flex-col justify-center px-3 py-3">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

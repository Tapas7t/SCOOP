import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { BellIcon } from '../../components/icons';
import { formatRelative } from '../../lib/format';
import { useAuth } from '../auth/authContext';
import { type AppNotification, useMarkRead, useNotifications } from './api';
import { notificationHref } from './target';

/** Bell with an unread badge and a dropdown of recent notifications. */
export function NotificationBell({ align = 'right' }: { align?: 'left' | 'right' }) {
  const { state } = useAuth();
  const role = state.status === 'authenticated' ? state.user.role : 'agent';
  const notifications = useNotifications();
  const markRead = useMarkRead();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const wrapper = useRef<HTMLDivElement>(null);
  const unread = notifications.data?.unreadCount ?? 0;
  const items = notifications.data?.data ?? [];

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const openItem = (n: AppNotification) => {
    setOpen(false);
    if (!n.readAt) markRead.mutate({ ids: [n.id] });
    const href = notificationHref(n, role);
    if (href) void navigate(href);
  };

  return (
    <div ref={wrapper} className="relative">
      <button
        type="button"
        aria-label={unread > 0 ? `Notifications, ${String(unread)} unread` : 'Notifications'}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen((v) => !v);
        }}
        className="relative rounded-lg p-2 max-md:p-3 text-gray-600 hover:bg-gray-100 hover:text-gray-900"
      >
        <BellIcon />
        {unread > 0 && (
          <span className="absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full bg-accent-500 px-1 text-[10px] leading-4 font-bold text-accent-950 ring-2 ring-white">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div
          id={panelId}
          role="region"
          aria-label="Notifications"
          className={`absolute top-full z-30 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-gray-200 bg-white shadow-overlay animate-pop-in ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
            <p className="text-sm font-semibold text-gray-900">Notifications</p>
            {unread > 0 && (
              <button
                type="button"
                className="text-xs font-medium text-brand-700 hover:underline max-md:min-h-11"
                onClick={() => {
                  markRead.mutate({ all: true });
                }}
              >
                Mark all read
              </button>
            )}
          </div>
          {items.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-gray-500">You're all caught up.</p>
          ) : (
            <ul className="max-h-96 divide-y divide-gray-100 overflow-y-auto">
              {items.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => {
                      openItem(n);
                    }}
                    className="flex w-full gap-3 px-4 py-3 text-left hover:bg-gray-50"
                  >
                    <span
                      aria-hidden="true"
                      className={`mt-1.5 size-2 shrink-0 rounded-full ${n.readAt ? 'bg-transparent' : 'bg-brand-600'}`}
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-gray-900">
                        {n.title}
                        {!n.readAt && <span className="sr-only"> (unread)</span>}
                      </span>
                      {n.body && (
                        <span className="line-clamp-2 block text-sm text-gray-600">{n.body}</span>
                      )}
                      <span className="block text-xs text-gray-500">
                        {formatRelative(n.createdAt)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Link
            to={role === 'admin' ? '/admin/notifications' : '/agent/notifications'}
            onClick={() => {
              setOpen(false);
            }}
            className="block rounded-b-xl border-t border-gray-100 px-4 py-3 text-center text-sm font-medium text-brand-700 hover:bg-gray-50"
          >
            See all notifications
          </Link>
        </div>
      )}
    </div>
  );
}

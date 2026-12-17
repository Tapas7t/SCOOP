import { NavLink, Outlet } from 'react-router';
import { CalendarIcon, InboxIcon, UserIcon } from '../components/icons';
import { Logo } from '../components/Logo';
import { useAuth } from '../features/auth/authContext';
import { NotificationBell } from '../features/notifications/NotificationBell';

const NAV = [
  { to: '/agent', label: 'My leads', icon: InboxIcon, end: true },
  { to: '/agent/follow-ups', label: 'Follow-ups', icon: CalendarIcon, end: false },
  { to: '/agent/profile', label: 'Profile', icon: UserIcon, end: false },
];

/** Mobile-first: content plus a fixed bottom nav (agents mostly work from their phones). */
export function AgentLayout() {
  const { state } = useAuth();
  const tenantName = state.status === 'authenticated' ? state.user.tenant.name : '';

  return (
    <div className="min-h-dvh pb-20">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-2xl items-center justify-between px-4">
          <Logo />
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm text-slate-500">{tenantName}</span>
            <NotificationBell />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-2xl p-4">
        <Outlet />
      </main>

      <nav
        aria-label="Main"
        className="pb-safe fixed inset-x-0 bottom-0 z-10 border-t border-slate-200 bg-white"
      >
        <ul className="mx-auto grid max-w-2xl grid-cols-3">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-medium ${
                    isActive ? 'text-brand-600' : 'text-slate-500 hover:text-slate-900'
                  }`
                }
              >
                <Icon />
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

import { Suspense } from 'react';
import { Link, NavLink, Outlet } from 'react-router';
import { DemoNotice } from '../components/DemoNotice';
import { PageSkeleton } from '../components/ui/Skeleton';
import { CalendarIcon, InboxIcon, UserIcon } from '../components/icons';
import { Logo } from '../components/Logo';
import { NotificationBell } from '../features/notifications/NotificationBell';
import { LiveUpdates } from '../features/realtime/LiveUpdates';
import { AccountMenu } from './AccountMenu';
import { SectionBack } from './SectionBack';

const NAV = [
  { to: '/agent', label: 'My leads', icon: InboxIcon, end: true },
  { to: '/agent/follow-ups', label: 'Follow-ups', icon: CalendarIcon, end: false },
  { to: '/agent/profile', label: 'Profile', icon: UserIcon, end: false },
];

/** Mobile-first: top bar, content, and a bottom nav on phones (inline nav from md). */
export function AgentLayout() {
  return (
    <div className="min-h-dvh pb-20 md:pb-0">
      <header className="sticky top-0 z-20 border-b border-gray-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-3 px-4">
          <Link
            to="/agent"
            aria-label="Scoop, my leads"
            className="flex items-center gap-2 max-md:min-h-11 max-md:min-w-11"
          >
            <Logo variant="mark" height={28} decorative />
            <span className="hidden text-base font-bold tracking-tight text-brand-700 sm:inline">
              Scoop
            </span>
          </Link>
          <nav aria-label="Main" className="hidden flex-1 justify-center gap-1 md:flex">
            {NAV.map(({ to, label, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `rounded-lg px-3 py-2 text-sm font-semibold ${
                    isActive ? 'bg-brand-50 text-brand-700' : 'text-gray-600 hover:bg-gray-100'
                  }`
                }
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="flex items-center gap-1">
            <NotificationBell />
            <AccountMenu trigger="avatar" placement="down" />
          </div>
        </div>
      </header>

      <main className="page-pad mx-auto max-w-3xl">
        <DemoNotice className="mb-4" />
        <SectionBack className="mb-4" />
        <Suspense fallback={<PageSkeleton />}>
          <Outlet />
        </Suspense>
      </main>
      <LiveUpdates role="agent" />

      <nav
        aria-label="Main"
        className="pb-safe fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white md:hidden"
      >
        <ul className="grid grid-cols-3">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={end}
                className={({ isActive }) =>
                  `relative flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-semibold ${
                    isActive ? 'text-brand-700' : 'text-gray-500 hover:text-gray-900'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute top-0 h-1 w-8 rounded-b-full bg-accent-500"
                      />
                    )}
                    <Icon />
                    {label}
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

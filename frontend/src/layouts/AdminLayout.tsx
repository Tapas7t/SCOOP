import { type ComponentType, Suspense, type SVGProps, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { PageSkeleton } from '../components/ui/Skeleton';
import {
  CloseIcon,
  HomeIcon,
  InboxIcon,
  MenuIcon,
  SettingsIcon,
  SidebarIcon,
  UploadIcon,
  UsersIcon,
} from '../components/icons';
import { Logo } from '../components/Logo';
import { Avatar } from '../components/ui/Avatar';
import { Tooltip } from '../components/ui/Tooltip';
import { useModal } from '../components/ui/useModal';
import { useAuth } from '../features/auth/authContext';
import { NotificationBell } from '../features/notifications/NotificationBell';
import { LiveUpdates } from '../features/realtime/LiveUpdates';
import { LogoutButton } from './LogoutButton';
import { SectionBack } from './SectionBack';
import { useSidebarCollapsed } from './sidebarPreference';

interface NavItem {
  to: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  end?: boolean;
}

const NAV: NavItem[] = [
  { to: '/admin', label: 'Dashboard', icon: HomeIcon, end: true },
  { to: '/admin/leads', label: 'Leads', icon: InboxIcon },
  { to: '/admin/team', label: 'Team', icon: UsersIcon },
  { to: '/admin/imports', label: 'Imports', icon: UploadIcon },
  { to: '/admin/settings', label: 'Settings', icon: SettingsIcon },
];

function SidebarNav({ collapsed }: { collapsed: boolean }) {
  return (
    <nav aria-label="Main" className="flex flex-1 flex-col gap-1">
      {NAV.map(({ to, label, icon: Icon, end }) => (
        <Tooltip key={to} label={label} show={collapsed}>
          <NavLink
            to={to}
            end={end ?? false}
            aria-label={collapsed ? label : undefined}
            className={({ isActive }) =>
              `relative flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-sm font-semibold transition-colors ${
                collapsed ? 'justify-center' : ''
              } ${
                isActive
                  ? 'bg-brand-50 text-brand-700'
                  : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
              }`
            }
          >
            {({ isActive }) => (
              <>
                {/* The orange marker on the active item. */}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute top-2 bottom-2 -left-3 w-1 rounded-r-full bg-accent-500"
                  />
                )}
                <Icon />
                {!collapsed && <span className="truncate">{label}</span>}
              </>
            )}
          </NavLink>
        </Tooltip>
      ))}
    </nav>
  );
}

function Account({ collapsed, onLogout }: { collapsed: boolean; onLogout: () => Promise<void> }) {
  const { state } = useAuth();
  const user = state.status === 'authenticated' ? state.user : null;
  if (!user) return null;
  return (
    <div className="border-t border-gray-200 pt-3">
      <div className={`flex items-center gap-3 ${collapsed ? 'justify-center' : 'px-1'}`}>
        <Tooltip label={`${user.name}, ${user.tenant.name}`} show={collapsed}>
          <span tabIndex={collapsed ? 0 : -1} className="rounded-full">
            <Avatar name={user.name} size="md" />
          </span>
        </Tooltip>
        {!collapsed && (
          <div className="min-w-0 text-sm">
            <p className="truncate font-semibold text-gray-900">{user.name}</p>
            <p className="truncate text-xs text-gray-500">
              {user.role === 'admin' ? 'Admin' : 'Agent'} · {user.tenant.name}
            </p>
          </div>
        )}
      </div>
      <LogoutButton
        onLogout={onLogout}
        compact={collapsed}
        className={`mt-2 ${collapsed ? 'justify-center' : 'w-full'}`}
      />
    </div>
  );
}

function MobileMenu({ onClose, onLogout }: { onClose: () => void; onLogout: () => Promise<void> }) {
  const panel = useRef<HTMLDivElement>(null);
  useModal(true, panel, onClose);
  return (
    <div className="fixed inset-0 z-40 md:hidden">
      <div
        aria-hidden="true"
        className="absolute inset-0 animate-fade-in bg-gray-950/40"
        onClick={onClose}
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        tabIndex={-1}
        className="relative flex h-full w-72 max-w-[85vw] animate-sheet-in flex-col gap-6 bg-white p-4 shadow-overlay"
      >
        <div className="flex items-center justify-between">
          <Logo height={26} />
          <button
            type="button"
            data-dialog-close
            aria-label="Close menu"
            onClick={onClose}
            className="rounded-lg p-2 text-gray-600 hover:bg-gray-100"
          >
            <CloseIcon />
          </button>
        </div>
        <SidebarNav collapsed={false} />
        <Account collapsed={false} onLogout={onLogout} />
      </div>
    </div>
  );
}

/** Admin shell: collapsible sidebar (Ctrl/Cmd+B) on desktop, slide-in menu on phones. */
export function AdminLayout() {
  const { logout } = useAuth();
  const { pathname, search } = useLocation();
  const [collapsed, toggle] = useSidebarCollapsed();
  // The phone menu is open for one location only, so navigating closes it.
  const [menuOpenOn, setMenuOpenOn] = useState<string | null>(null);
  const here = pathname + search;
  const menuOpen = menuOpenOn === here;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggle();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [toggle]);

  return (
    <div className="min-h-dvh md:flex">
      {/* Desktop sidebar */}
      <aside
        aria-label="Sidebar"
        className={`sticky top-0 z-30 hidden h-dvh shrink-0 flex-col gap-6 border-r border-gray-200 bg-white px-3 py-4 transition-[width] duration-200 ease-out md:flex ${
          collapsed ? 'w-[4.5rem]' : 'w-64'
        }`}
      >
        <div
          className={`flex items-center gap-2 ${collapsed ? 'flex-col' : 'justify-between pl-2'}`}
        >
          {collapsed ? <Logo variant="mark" height={32} /> : <Logo height={30} />}
          <NotificationBell align="left" />
        </div>
        <SidebarNav collapsed={collapsed} />
        <Tooltip label="Expand sidebar (Ctrl+B)" show={collapsed}>
          <button
            type="button"
            onClick={toggle}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-keyshortcuts="Control+B Meta+B"
            className={`flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium text-gray-500 hover:bg-gray-100 hover:text-gray-900 ${
              collapsed ? 'justify-center' : ''
            }`}
          >
            <SidebarIcon />
            {!collapsed && (
              <>
                <span className="flex-1 text-left">Collapse</span>
                <kbd className="rounded border border-gray-200 px-1.5 text-xs text-gray-500">
                  Ctrl B
                </kbd>
              </>
            )}
          </button>
        </Tooltip>
        <Account collapsed={collapsed} onLogout={logout} />
      </aside>

      {/* Phone top bar */}
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-gray-200 bg-white/95 px-2 backdrop-blur md:hidden">
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="rounded-lg p-2 text-gray-700 hover:bg-gray-100"
            aria-label="Open menu"
            aria-expanded={menuOpen}
            onClick={() => {
              setMenuOpenOn(here);
            }}
          >
            <MenuIcon />
          </button>
          <Logo height={24} />
        </div>
        <NotificationBell />
      </header>
      {menuOpen && (
        <MobileMenu
          onClose={() => {
            setMenuOpenOn(null);
          }}
          onLogout={logout}
        />
      )}

      <main className="page-pad mx-auto w-full max-w-7xl min-w-0 flex-1 md:py-8">
        <SectionBack className="mb-4" />
        <Suspense fallback={<PageSkeleton />}>
          <Outlet />
        </Suspense>
      </main>
      <LiveUpdates role="admin" />
    </div>
  );
}

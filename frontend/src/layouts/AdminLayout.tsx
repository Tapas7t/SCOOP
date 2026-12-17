import { type ComponentType, type SVGProps, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import {
  CloseIcon,
  HomeIcon,
  InboxIcon,
  LogoutIcon,
  MenuIcon,
  SettingsIcon,
  UploadIcon,
  UsersIcon,
} from '../components/icons';
import { Logo } from '../components/Logo';
import { Button } from '../components/ui/Button';
import { useAuth } from '../features/auth/authContext';
import { NotificationBell } from '../features/notifications/NotificationBell';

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

function SidebarNav() {
  return (
    <nav aria-label="Main" className="flex flex-1 flex-col gap-1">
      {NAV.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end ?? false}
          className={({ isActive }) =>
            `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${
              isActive
                ? 'bg-brand-50 text-brand-700'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`
          }
        >
          <Icon />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

export function AdminLayout() {
  const { state, logout } = useAuth();
  const user = state.status === 'authenticated' ? state.user : null;
  const { pathname } = useLocation();
  // The mobile drawer is open for one path only, so navigating closes it.
  const [menuOpenOn, setMenuOpenOn] = useState<string | null>(null);
  const menuOpen = menuOpenOn === pathname;

  const account = (
    <div className="border-t border-slate-200 pt-4">
      <p className="truncate text-sm font-medium text-slate-900">{user?.name}</p>
      <p className="truncate text-xs text-slate-500">{user?.email}</p>
      <Button
        variant="ghost"
        className="mt-2 w-full justify-start px-3"
        onClick={() => void logout()}
      >
        <LogoutIcon />
        Log out
      </Button>
    </div>
  );

  return (
    <div className="min-h-dvh md:flex">
      {/* Desktop sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col gap-6 border-r border-slate-200 bg-white p-4 md:flex">
        <div>
          <div className="flex items-center justify-between">
            <Logo />
            <NotificationBell align="left" />
          </div>
          <p className="mt-1 truncate text-sm text-slate-500">{user?.tenant.name}</p>
        </div>
        <SidebarNav />
        {account}
      </aside>

      {/* Mobile top bar + drawer */}
      <header className="flex h-14 items-center justify-between border-b border-slate-200 bg-white px-4 md:hidden">
        <div className="min-w-0">
          <Logo />
        </div>
        <div className="flex items-center gap-1">
          <NotificationBell />
          <button
            type="button"
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
            onClick={() => {
              setMenuOpenOn(menuOpen ? null : pathname);
            }}
          >
            {menuOpen ? <CloseIcon /> : <MenuIcon />}
          </button>
        </div>
      </header>
      {menuOpen && (
        <div className="flex flex-col gap-4 border-b border-slate-200 bg-white p-4 md:hidden">
          <p className="truncate text-sm text-slate-500">{user?.tenant.name}</p>
          <SidebarNav />
          {account}
        </div>
      )}

      <main className="min-w-0 flex-1 p-4 md:p-8">
        <Outlet />
      </main>
    </div>
  );
}

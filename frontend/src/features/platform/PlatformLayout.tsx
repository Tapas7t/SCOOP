import { Outlet } from 'react-router';
import { LogoutIcon } from '../../components/icons';
import { Logo } from '../../components/Logo';
import { Button } from '../../components/ui/Button';
import { usePlatformAuth } from './platformAuthContext';

export function PlatformLayout() {
  const { admin, logout } = usePlatformAuth();
  return (
    <div className="min-h-dvh">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4">
          <div className="flex items-center gap-3">
            <Logo />
            <span className="rounded-md bg-slate-900 px-2 py-0.5 text-xs font-medium text-white">
              Platform
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden text-sm text-slate-600 sm:inline">{admin?.email}</span>
            <Button variant="ghost" onClick={logout}>
              <LogoutIcon />
              Log out
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}

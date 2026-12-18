import { Suspense } from 'react';
import { Outlet } from 'react-router';
import { ShieldIcon } from '../../components/icons';
import { PageSkeleton } from '../../components/ui/Skeleton';
import { Logo } from '../../components/Logo';
import { Avatar } from '../../components/ui/Avatar';
import { LogoutButton } from '../../layouts/LogoutButton';
import { usePlatformAuth } from './platformAuthContext';

export function PlatformLayout() {
  const { admin, logout } = usePlatformAuth();
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-gray-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 md:px-6">
          <div className="flex items-center gap-3">
            <Logo height={26} />
            <span className="inline-flex items-center gap-1 rounded-md bg-brand-900 px-2 py-0.5 text-xs font-semibold text-white">
              <ShieldIcon className="size-3.5" />
              Platform
            </span>
          </div>
          <div className="flex items-center gap-2">
            {admin && (
              <span className="hidden items-center gap-2 text-sm text-gray-600 sm:flex">
                <Avatar name={admin.name || admin.email} size="sm" />
                {admin.email}
              </span>
            )}
            <LogoutButton onLogout={logout} />
          </div>
        </div>
      </header>
      <main className="page-pad mx-auto max-w-6xl md:py-8">
        <Suspense fallback={<PageSkeleton />}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}

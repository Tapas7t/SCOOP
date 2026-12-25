import type { ReactNode } from 'react';
import { Navigate, Outlet } from 'react-router';
import { FullPageSpinner } from '../../components/ui/Spinner';
import { SessionUnavailable } from '../auth/SessionUnavailable';
import { usePlatformAuth } from './platformAuthContext';

/** Platform pages need a platform session (tenant sessions don't count). */
export function RequirePlatformAuth({ children }: { children?: ReactNode }) {
  const { status, notice } = usePlatformAuth();
  if (status === 'loading') return <FullPageSpinner label="Loading your session" />;
  if (status === 'unavailable') {
    return <SessionUnavailable message={notice} loginPath="/platform/login" />;
  }
  if (status === 'signedOut') return <Navigate to="/platform/login" replace />;
  return children ?? <Outlet />;
}

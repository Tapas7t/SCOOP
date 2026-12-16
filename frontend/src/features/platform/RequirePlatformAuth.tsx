import type { ReactNode } from 'react';
import { Navigate, Outlet } from 'react-router';
import { usePlatformAuth } from './platformAuthContext';

/** Platform pages need a platform session (tenant sessions don't count). */
export function RequirePlatformAuth({ children }: { children?: ReactNode }) {
  const { admin } = usePlatformAuth();
  if (admin === null) return <Navigate to="/platform/login" replace />;
  return children ?? <Outlet />;
}

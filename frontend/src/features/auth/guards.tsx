// Route guards (blueprint §7 "Route Protection").
import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { FullPageSpinner } from '../../components/ui/Spinner';
import { useAuth } from './authContext';
import { SessionUnavailable } from './SessionUnavailable';
import { homePathFor, type UserRole } from './types';

/** Signed-in tenant users only; others go to /login and come back afterwards. */
export function RequireAuth({ children }: { children?: ReactNode }) {
  const { state, notice } = useAuth();
  const location = useLocation();
  if (state.status === 'loading') return <FullPageSpinner label="Loading your session" />;
  if (state.status === 'unavailable') {
    return <SessionUnavailable message={notice} loginPath="/login" />;
  }
  if (state.status === 'anonymous') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  // TEAM-6: a temporary password must be replaced before anything else.
  if (state.user.mustChangePassword === true && location.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />;
  }
  return children ?? <Outlet />;
}

/** Use inside RequireAuth. A user with another role is sent to their own home. */
export function RequireRole({ roles, children }: { roles: UserRole[]; children?: ReactNode }) {
  const { state } = useAuth();
  if (state.status !== 'authenticated') return <Navigate to="/login" replace />;
  if (!roles.includes(state.user.role)) {
    return <Navigate to={homePathFor(state.user.role)} replace />;
  }
  return children ?? <Outlet />;
}

/** For /login and friends: a signed-in user goes straight to their home. */
export function RedirectIfAuthenticated({ children }: { children?: ReactNode }) {
  const { state } = useAuth();
  if (state.status === 'loading') return <FullPageSpinner label="Loading your session" />;
  if (state.status === 'authenticated') {
    return <Navigate to={homePathFor(state.user.role)} replace />;
  }
  return children ?? <Outlet />;
}

/** "/" → the user's home, or the login page. */
export function HomeRedirect() {
  const { state } = useAuth();
  if (state.status === 'loading') return <FullPageSpinner label="Loading your session" />;
  return (
    <Navigate
      to={state.status === 'authenticated' ? homePathFor(state.user.role) : '/login'}
      replace
    />
  );
}

// Tenant-user session (blueprint §7). Bootstraps with POST /auth/refresh then GET /users/me.
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isSessionRefused, toApiError } from '../../lib/api/errors';
import { tenantSessionExpired } from '../../lib/auth/events';
import { ServerUnavailableError, warmupEnabled } from '../../lib/api/warmup';
import {
  forgetSignedIn,
  maybeSignedIn,
  refreshAtStartup,
  rememberSignedIn,
  tenantHint,
} from '../../lib/auth/session';
import { tenantTokenStore } from '../../lib/auth/tokenStore';
import * as authApi from './api';
import { AuthContext, type AuthContextValue, type AuthState } from './authContext';
import { UNREACHABLE_NOTICE } from './SessionUnavailable';

const SUSPENDED_NOTICE = 'This business account is suspended. Contact support.';
const EXPIRED_NOTICE = 'Your session has expired. Please log in again.';
const BUSY_NOTICE =
  'Too many sign-in checks from your network right now. Wait a minute, then reload the page.';

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  // Split deployment (C7): someone who never signed in here has no session to restore, so
  // don't make them wait for a sleeping API before showing the public pages.
  const [skipRestore] = useState(() => warmupEnabled() && !maybeSignedIn());
  const [state, setState] = useState<AuthState>(
    skipRestore ? { status: 'anonymous', user: null } : { status: 'loading', user: null },
  );
  const [notice, setNotice] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // StrictMode runs effects twice in development; refreshAccessToken is single-flight too,
    // so the rotating refresh cookie is never sent twice.
    if (started.current || skipRestore) return;
    started.current = true;
    void (async () => {
      try {
        // A 429 is retried as the server asks: it doesn't mean the session is gone.
        await refreshAtStartup();
        const user = await authApi.fetchCurrentUser();
        setState({ status: 'authenticated', user });
      } catch (error) {
        // The API never came up: nothing was sent, the session may well be fine. Stay on the
        // loading screen; the warm-up notice offers a retry (no half-signed-in state).
        if (error instanceof ServerUnavailableError) return;
        tenantTokenStore.clear();
        const code = toApiError(error).code;
        if (!isSessionRefused(error)) {
          // No usable answer, or still limited after the retries. The session may well be valid
          // (its cookie and the hint are kept), so offer a retry instead of the login page.
          setNotice(code === 'RATE_LIMIT_EXCEEDED' ? BUSY_NOTICE : UNREACHABLE_NOTICE);
          setState({ status: 'unavailable', user: null });
          return;
        }
        if (code === 'TENANT_SUSPENDED') setNotice(SUSPENDED_NOTICE);
        else if (tenantHint.certain()) setNotice(EXPIRED_NOTICE);
        forgetSignedIn();
        setState({ status: 'anonymous', user: null });
      }
    })();
  }, [skipRestore]);

  useEffect(
    () =>
      tenantSessionExpired.subscribe(() => {
        forgetSignedIn();
        queryClient.clear();
        setNotice(EXPIRED_NOTICE);
        setState({ status: 'anonymous', user: null });
      }),
    [queryClient],
  );

  const login = useCallback(async (identifier: string, password: string) => {
    const tokens = await authApi.login(identifier, password);
    tenantTokenStore.set(tokens.accessToken);
    rememberSignedIn();
    const user = await authApi.fetchCurrentUser();
    setNotice(null);
    setState({ status: 'authenticated', user });
    return user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // Logging out locally is what matters; the server session expires on its own.
    } finally {
      tenantTokenStore.clear();
      forgetSignedIn();
      queryClient.clear();
      setNotice(null);
      setState({ status: 'anonymous', user: null });
    }
  }, [queryClient]);

  const reloadUser = useCallback(async () => {
    const user = await authApi.fetchCurrentUser();
    setState({ status: 'authenticated', user });
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ state, notice, login, logout, reloadUser }),
    [state, notice, login, logout, reloadUser],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

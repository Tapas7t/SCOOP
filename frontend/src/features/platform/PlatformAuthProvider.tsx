// Platform owner session, separate from tenant auth. The token lives in memory; after a page
// reload the server hands it back (an HttpOnly cookie says who signed in here), once it has
// checked the owner again. Nothing renews it: it ends 15 minutes after signing in, or on any 401.
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isSessionRefused, toApiError } from '../../lib/api/errors';
import { ServerUnavailableError } from '../../lib/api/warmup';
import { platformSessionExpired } from '../../lib/auth/events';
import { platformHint } from '../../lib/auth/session';
import { platformTokenStore } from '../../lib/auth/tokenStore';
import { UNREACHABLE_NOTICE } from '../auth/SessionUnavailable';
import { platformLogin, platformLogout, restorePlatformSession } from './api';
import {
  PlatformAuthContext,
  type PlatformAuthStatus,
  type PlatformAuthValue,
} from './platformAuthContext';
import type { PlatformAdmin } from './types';

export const PLATFORM_EXPIRED_NOTICE = 'Session expired, please log in again';

export function PlatformAuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [admin, setAdmin] = useState<PlatformAdmin | null>(null);
  // Almost nobody is a platform owner: only ask the server when one signed in here.
  const [status, setStatus] = useState<PlatformAuthStatus>(() =>
    platformHint.maybe() ? 'loading' : 'signedOut',
  );
  const [notice, setNotice] = useState<string | null>(null);
  const restore = useRef(status === 'loading');

  useEffect(() => {
    if (!restore.current) return; // also: once only, although StrictMode runs effects twice
    restore.current = false;
    void (async () => {
      try {
        const session = await restorePlatformSession();
        platformTokenStore.set(session.accessToken);
        setAdmin(session.admin);
        setStatus('signedIn');
      } catch (error) {
        // The API never woke up: the warm-up notice offers a retry (as in AuthProvider).
        if (error instanceof ServerUnavailableError) return;
        if (isSessionRefused(error)) {
          if (platformHint.certain()) setNotice(PLATFORM_EXPIRED_NOTICE);
          platformHint.forget();
          setStatus('signedOut');
          return;
        }
        setNotice(
          toApiError(error).code === 'RATE_LIMIT_EXCEEDED'
            ? 'Too many requests from your network right now. Wait a minute, then try again.'
            : UNREACHABLE_NOTICE,
        );
        setStatus('unavailable');
      }
    })();
  }, []);

  useEffect(
    () =>
      platformSessionExpired.subscribe(() => {
        queryClient.removeQueries({ queryKey: ['platform'] });
        platformHint.forget();
        setNotice(PLATFORM_EXPIRED_NOTICE);
        setAdmin(null);
        setStatus('signedOut');
      }),
    [queryClient],
  );

  const login = useCallback(async (email: string, password: string, code: string) => {
    const result = await platformLogin(email, password, code);
    platformTokenStore.set(result.accessToken);
    platformHint.remember();
    setNotice(null);
    setAdmin(result.admin);
    setStatus('signedIn');
  }, []);

  const logout = useCallback(() => {
    const token = platformTokenStore.get();
    platformTokenStore.clear();
    platformHint.forget();
    // Signed out here whatever the server answers; if it can't be reached, the token runs out
    // on its own within 15 minutes.
    if (token !== null) platformLogout(token).catch(() => undefined);
    queryClient.removeQueries({ queryKey: ['platform'] });
    setNotice(null);
    setAdmin(null);
    setStatus('signedOut');
  }, [queryClient]);

  const value = useMemo<PlatformAuthValue>(
    () => ({ status, admin, notice, login, logout }),
    [status, admin, notice, login, logout],
  );
  return <PlatformAuthContext.Provider value={value}>{children}</PlatformAuthContext.Provider>;
}

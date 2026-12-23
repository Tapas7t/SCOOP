// Platform owner session: in memory only, separate from tenant auth, no refresh token.
// A page reload or any 401 means logging in again.
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { platformSessionExpired } from '../../lib/auth/events';
import { platformTokenStore } from '../../lib/auth/tokenStore';
import { platformLogin, platformLogout } from './api';
import { PlatformAuthContext, type PlatformAuthValue } from './platformAuthContext';
import type { PlatformAdmin } from './types';

export const PLATFORM_EXPIRED_NOTICE = 'Session expired, please log in again';

export function PlatformAuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [admin, setAdmin] = useState<PlatformAdmin | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(
    () =>
      platformSessionExpired.subscribe(() => {
        queryClient.removeQueries({ queryKey: ['platform'] });
        setNotice(PLATFORM_EXPIRED_NOTICE);
        setAdmin(null);
      }),
    [queryClient],
  );

  const login = useCallback(async (email: string, password: string, code: string) => {
    const result = await platformLogin(email, password, code);
    platformTokenStore.set(result.accessToken);
    setNotice(null);
    setAdmin(result.admin);
  }, []);

  const logout = useCallback(() => {
    const token = platformTokenStore.get();
    platformTokenStore.clear();
    // Signed out here whatever the server answers; if it can't be reached, the token runs out
    // on its own within 15 minutes.
    if (token !== null) platformLogout(token).catch(() => undefined);
    queryClient.removeQueries({ queryKey: ['platform'] });
    setNotice(null);
    setAdmin(null);
  }, [queryClient]);

  const value = useMemo<PlatformAuthValue>(
    () => ({ admin, notice, login, logout }),
    [admin, notice, login, logout],
  );
  return <PlatformAuthContext.Provider value={value}>{children}</PlatformAuthContext.Provider>;
}

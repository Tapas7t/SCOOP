import { createContext, useContext } from 'react';
import type { PlatformAdmin } from './types';

/**
 * loading: checking for a session after a page load. unavailable: it couldn't be checked (no
 * connection, a server error), so it may still be valid.
 */
export type PlatformAuthStatus = 'loading' | 'unavailable' | 'signedOut' | 'signedIn';

export interface PlatformAuthValue {
  status: PlatformAuthStatus;
  admin: PlatformAdmin | null;
  /** e.g. "Session expired, please log in again" after a 401. */
  notice: string | null;
  /** code: the 6-digit authenticator code (PRD §8: MFA required for platform owners). */
  login: (email: string, password: string, code: string) => Promise<void>;
  logout: () => void;
}

export const PlatformAuthContext = createContext<PlatformAuthValue | null>(null);

export function usePlatformAuth(): PlatformAuthValue {
  const value = useContext(PlatformAuthContext);
  if (value === null) throw new Error('usePlatformAuth must be used inside <PlatformAuthProvider>');
  return value;
}

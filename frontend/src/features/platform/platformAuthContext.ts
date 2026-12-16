import { createContext, useContext } from 'react';
import type { PlatformAdmin } from './types';

export interface PlatformAuthValue {
  admin: PlatformAdmin | null;
  /** e.g. "Session expired, please log in again" after a 401. */
  notice: string | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
}

export const PlatformAuthContext = createContext<PlatformAuthValue | null>(null);

export function usePlatformAuth(): PlatformAuthValue {
  const value = useContext(PlatformAuthContext);
  if (value === null) throw new Error('usePlatformAuth must be used inside <PlatformAuthProvider>');
  return value;
}

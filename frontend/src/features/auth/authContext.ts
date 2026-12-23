import { createContext, useContext } from 'react';
import type { CurrentUser } from './types';

export type AuthState =
  | { status: 'loading'; user: null }
  | { status: 'anonymous'; user: null }
  /** The session couldn't be checked (no connection, a server error): it may still be valid. */
  | { status: 'unavailable'; user: null }
  | { status: 'authenticated'; user: CurrentUser };

export interface AuthContextValue {
  state: AuthState;
  /** A message for the login page, e.g. after the session expired. */
  notice: string | null;
  /** `identifier`: email or phone number. */
  login: (identifier: string, password: string) => Promise<CurrentUser>;
  logout: () => Promise<void>;
  /** Re-reads GET /users/me, e.g. after changing availability. */
  reloadUser: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (value === null) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}

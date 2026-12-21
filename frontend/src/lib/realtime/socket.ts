// Live updates over Socket.io (PRD Phase 2). One connection per signed-in tab, authenticated
// with the in-memory access token on every (re)connect. The server closes the socket when the
// token expires; we refresh the token and reconnect. While the socket is down, screens fall
// back to polling (see `pollWhenOffline`).
import { useSyncExternalStore } from 'react';
import { io, type Socket } from 'socket.io-client';
import { env } from '../env';
import { refreshAccessToken } from '../auth/session';
import { tenantTokenStore } from '../auth/tokenStore';

export interface LiveNotification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  leadId: string | null;
  importId: string | null;
  createdAt: string;
}

export interface ServerEvents {
  'lead:assigned': (payload: { leadId: string; name: string }) => void;
  'lead:updated': (payload: { leadIds: string[] }) => void;
  'followup:due': (payload: { followUpId: string; leadId: string; title: string }) => void;
  'notification:new': (payload: LiveNotification) => void;
  'import:progress': (payload: {
    importId: string;
    status: string;
    processed: number;
    total: number;
  }) => void;
}

export type LiveSocket = Socket<ServerEvents, Record<string, never>>;

// --- connection status (for the polling fallback) ------------------------------------------
let connected = false;
const listeners = new Set<() => void>();

function setConnected(next: boolean) {
  if (connected === next) return;
  connected = next;
  for (const listener of listeners) listener();
}

export function isLiveConnected(): boolean {
  return connected;
}

export function useLiveConnected(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    isLiveConnected,
    () => false,
  );
}

/** A TanStack Query refetchInterval: poll every `ms` only while live updates are down. */
export function pollWhenOffline(ms: number): () => number | false {
  return () => (connected ? false : ms);
}

// --- the connection ------------------------------------------------------------------------
const AUTH_ERRORS = new Set(['TOKEN_EXPIRED', 'TOKEN_INVALID', 'UNAUTHORIZED']);
/** Give up on refreshing after this many auth failures in a row (polling still works). */
const MAX_AUTH_RETRIES = 3;

export function connectLive(): LiveSocket {
  const socket: LiveSocket = io(env.realtimeUrl, {
    // A function, so every reconnect sends the current (possibly refreshed) token.
    auth: (cb) => {
      cb({ token: tenantTokenStore.get() ?? '' });
    },
    transports: ['websocket', 'polling'],
    withCredentials: true,
    reconnectionDelayMax: 30_000,
  });
  let authFailures = 0;

  const refreshAndReconnect = () => {
    if (authFailures >= MAX_AUTH_RETRIES) return;
    authFailures += 1;
    refreshAccessToken()
      .then(() => {
        socket.connect();
      })
      .catch(() => {
        // Signed out elsewhere: the API's own 401 handling takes the user to the login page.
      });
  };

  socket.on('connect', () => {
    authFailures = 0;
    setConnected(true);
  });
  socket.on('disconnect', (reason) => {
    setConnected(false);
    // The server ends the connection when the access token expires.
    if (reason === 'io server disconnect') refreshAndReconnect();
  });
  socket.on('connect_error', (error) => {
    setConnected(false);
    const code = (error as Error & { data?: { code?: string } }).data?.code;
    if (code !== undefined && AUTH_ERRORS.has(code)) refreshAndReconnect();
  });
  return socket;
}

export function disconnectLive(socket: LiveSocket) {
  socket.removeAllListeners();
  socket.disconnect();
  setConnected(false);
}

// Invite and reset links carry the token in the URL fragment (#token=...), which browsers never
// send to servers. Read it once, then remove it from the address bar and history immediately so
// it can't leak via screenshots, copy-paste or the back button.
import { useEffect, useState } from 'react';

export function readHashToken(hash: string = window.location.hash): string | null {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const token = params.get('token');
  return token !== null && /^[A-Za-z0-9_-]{16,256}$/.test(token) ? token : null;
}

export function clearHash(): void {
  if (window.location.hash === '') return;
  const { pathname, search } = window.location;
  // Keep history.state: the router stores its own keys there.
  window.history.replaceState(window.history.state, '', pathname + search);
}

export function useHashToken(): string | null {
  const [token] = useState(() => readHashToken());
  useEffect(() => {
    clearHash();
  }, []);
  return token;
}

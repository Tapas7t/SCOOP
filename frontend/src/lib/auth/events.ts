// Tiny pub/sub so the API layer can tell React that a session ended (no router or React imports).
type Listener = () => void;

export function createSignal() {
  const listeners = new Set<Listener>();
  return {
    subscribe(listener: Listener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit(): void {
      for (const listener of listeners) listener();
    },
  };
}

/** Tenant session could not be refreshed (refresh token expired, revoked or reused). */
export const tenantSessionExpired = createSignal();
/** Platform token rejected (expired or invalid); platform sessions have no refresh. */
export const platformSessionExpired = createSignal();

// Access tokens live in memory only (blueprint §8): never localStorage / sessionStorage.
// Tenant users and the platform owner each get their own store.
export interface TokenStore {
  get(): string | null;
  set(token: string): void;
  clear(): void;
}

export function createTokenStore(): TokenStore {
  let token: string | null = null;
  return {
    get: () => token,
    set: (next) => {
      token = next;
    },
    clear: () => {
      token = null;
    },
  };
}

export const tenantTokenStore = createTokenStore();
export const platformTokenStore = createTokenStore();

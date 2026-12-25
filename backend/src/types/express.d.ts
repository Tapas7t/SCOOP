// Augments Express's Request with fields our middleware sets.
import type { AuthContext } from '../modules/auth/auth.service.js';

declare global {
  namespace Express {
    interface Request {
      /** Set by requestId(): incoming X-Request-Id if well-formed, otherwise a UUID. */
      id: string;
      /** Set by requireAuth() from a verified tenant access token. */
      auth?: AuthContext;
      /** Set by requirePlatformAuth() from a verified platform access token. */
      platformAdmin?: { id: string; tokenVersion: number };
    }
  }
}

import type { Mailer } from '../../services/mailer.js';

/** Everything auth needs from the environment, passed in so tests can supply their own. */
export interface AuthConfig {
  accessTokenSecret: string;
  platformTokenSecret: string;
  /** Access JWT lifetime for tenant and platform tokens, e.g. '15m'. */
  accessTokenTtl: string;
  refreshTokenTtlMs: number;
  /** Frontend origin for invite / reset links. */
  clientUrl: string;
  /** Secure flag on the refresh cookie (true in production). */
  secureCookies: boolean;
  /** ENCRYPTION_KEY (64 hex chars): seals platform owners' TOTP secrets (PRD §8). */
  encryptionKey: string;
}

export interface AuthDeps {
  config: AuthConfig;
  mailer: Mailer;
}

export const REFRESH_COOKIE_NAME = 'scoop_rt';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

/**
 * The platform owner's access token, again as a cookie, so a page reload can pick the session up.
 * Only POST /platform/auth/session reads it; every other platform route needs the bearer header.
 */
export const PLATFORM_COOKIE_NAME = 'scoop_pt';
export const PLATFORM_COOKIE_PATH = '/api/v1/platform/auth';

/** PRD AUTH-7: 5 failed logins → locked for 15 minutes. */
export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MS = 15 * 60_000;

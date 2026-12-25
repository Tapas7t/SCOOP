import type { CorsOptions } from 'cors';
import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { verifyTenantAccessToken } from '../modules/auth/tokens.js';
import { AppError, errorBody } from '../utils/AppError.js';

/**
 * CORS with an explicit allowlist and credentials (for the refresh cookie).
 * Requests without an Origin header (curl, server-to-server, health checks) pass;
 * a browser Origin outside the list is rejected with 403 FORBIDDEN.
 */
export function corsOptions(allowedOrigins: readonly string[]): CorsOptions {
  const allowed = new Set(allowedOrigins);
  return {
    origin: (origin, callback) => {
      if (origin === undefined || allowed.has(origin)) {
        callback(null, true);
      } else {
        callback(new AppError(403, 'FORBIDDEN', 'Origin not allowed'));
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    // Response headers the allowed origins may read. Content-Disposition carries the file
    // name of CSV downloads (leads and report exports), which the app reads cross-origin.
    exposedHeaders: [
      'X-Request-Id',
      'RateLimit',
      'RateLimit-Policy',
      'Retry-After',
      'Content-Disposition',
    ],
  };
}

// ── Rate limits ─────────────────────────────────────────────────────────────
//
// Many people of one business often share one public IP (an office network), so a budget per
// IP alone makes colleagues use up each other's requests. Where the server can establish who
// is calling (a verified access token, a refresh cookie that matches a live session), the
// budget belongs to that person or session. Per-IP budgets remain as the safeguard for
// unidentified traffic and as a ceiling on everything from one address. Nothing the client
// merely claims (a user id, an email, an unverified header) ever chooses the bucket.

/** The client's address as a key (IPv6 grouped by /56, as express-rate-limit recommends). */
function clientIp(req: Request): string {
  return ipKeyGenerator(req.ip ?? '');
}

const BEARER = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/;

/** The user id of a VALID tenant access token on the request (signature and expiry checked). */
function verifiedTenantUser(req: Request, accessTokenSecret: string): string | null {
  const token = BEARER.exec(req.get('authorization') ?? '')?.[1];
  if (token === undefined) return null;
  try {
    return verifyTenantAccessToken(token, accessTokenSecret).sub;
  } catch {
    return null;
  }
}

function limiter(options: {
  windowMs: number;
  limit: number | ((req: Request) => number);
  key: (req: Request) => string;
  message?: string;
  skip?: (req: Request) => boolean;
}): RequestHandler {
  const message = options.message ?? 'Too many requests, please try again later';
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    keyGenerator: options.key,
    ...(options.skip ? { skip: options.skip } : {}),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json(errorBody('RATE_LIMIT_EXCEEDED', message));
    },
  });
}

export interface ApiLimits {
  /** Per signed-in user, or per IP for anonymous / unverifiable requests (PRD §8: 100/min). */
  perMinute?: number | undefined;
  /** Ceiling on everything from one IP, however many people share it. */
  perIpPerMinute?: number | undefined;
}

/**
 * Global /api limit (PRD §8: 100 requests per minute). A request with a valid tenant access
 * token counts against its user; anything else (no token, a forged or expired one, platform
 * tokens) counts against its IP. A per-IP ceiling sits on top of both.
 */
export function apiRateLimiter(accessTokenSecret: string, limits: ApiLimits = {}) {
  const perUserOrIp = limiter({
    windowMs: 60_000,
    limit: limits.perMinute ?? 100,
    key: (req) => {
      const userId = verifiedTenantUser(req, accessTokenSecret);
      return userId === null ? `api:ip:${clientIp(req)}` : `api:user:${userId}`;
    },
  });
  const perIp = limiter({
    windowMs: 60_000,
    limit: limits.perIpPerMinute ?? 1_000,
    key: (req) => `api-ceiling:${clientIp(req)}`,
  });
  return [perIp, perUserOrIp];
}

/**
 * Paths under /api/v1/auth and /api/v1/platform/auth that are NOT credential checks, so not
 * under the strict per-IP limit: session upkeep (refresh, the platform's session restore,
 * logout) and signed-in routes, which have limits of their own in the routers. Exact matches
 * only: any other spelling falls back to the strict limit.
 */
const SESSION_TRAFFIC = new Set([
  'POST /refresh',
  'POST /session',
  'POST /logout',
  'GET /sessions',
  'POST /change-password',
]);
const REVOKE_SESSION = /^\/sessions\/[0-9a-f]{24}$/;

function isSessionTraffic(req: Request): boolean {
  return (
    SESSION_TRAFFIC.has(`${req.method} ${req.path}`) ||
    (req.method === 'DELETE' && REVOKE_SESSION.test(req.path))
  );
}

/**
 * Credential checks (PRD §8: 10 requests per minute per IP): login, password reset, invite
 * and email links, signup. Every request counts, successful ones too: forgot-password always
 * answers 200, so skipping successes would leave it unlimited. With `exemptSessionTraffic`
 * refresh, session restore, logout and signed-in routes are left to their own limits.
 */
export function authRateLimiter(limit = 10, options: { exemptSessionTraffic?: boolean } = {}) {
  return limiter({
    windowMs: 60_000,
    limit,
    key: (req) => `auth:${clientIp(req)}`,
    ...(options.exemptSessionTraffic ? { skip: isSessionTraffic } : {}),
  });
}

export interface SessionLimits {
  /** Refreshes per minute for one live session (stable across token rotation). */
  refreshPerSessionPerMinute?: number | undefined;
  /** Refreshes per minute per IP with a cookie that matches no live session (or none). */
  unknownRefreshPerMinute?: number | undefined;
  /** Ceiling on refresh + logout from one IP, however many sessions share it. */
  perIpPerMinute?: number | undefined;
}

/** Set by resolveRefreshSession: the live session the refresh cookie belongs to, if any. */
export const REFRESH_SESSION = Symbol('refreshSession');
type WithRefreshSession = Request & { [REFRESH_SESSION]?: string | null };

/**
 * Looks up which live session the refresh cookie belongs to, so the refresh limit can be
 * counted per session. The cookie only picks a bucket after the server found it in the
 * database; a random, expired, revoked or rotated-away token resolves to null and is counted
 * against the IP with the strict budget.
 */
export function resolveRefreshSession(
  lookup: (req: Request) => Promise<string | null>,
): RequestHandler {
  return async (req, _res, next) => {
    (req as WithRefreshSession)[REFRESH_SESSION] = await lookup(req);
    next();
  };
}

/** Per-session refresh limit (after resolveRefreshSession). */
export function refreshRateLimiter(limits: SessionLimits = {}) {
  const perSession = limits.refreshPerSessionPerMinute ?? 20;
  const unknown = limits.unknownRefreshPerMinute ?? 10;
  const sessionOf = (req: Request) => (req as WithRefreshSession)[REFRESH_SESSION] ?? null;
  return limiter({
    windowMs: 60_000,
    limit: (req) => (sessionOf(req) === null ? unknown : perSession),
    key: (req) => {
      const session = sessionOf(req);
      return session === null ? `refresh:ip:${clientIp(req)}` : `refresh:session:${session}`;
    },
  });
}

/** Ceiling on session upkeep (refresh, session restore, logout) from one IP. */
export function sessionTrafficIpLimiter(limits: SessionLimits = {}) {
  return limiter({
    windowMs: 60_000,
    limit: limits.perIpPerMinute ?? 300,
    key: (req) => `session-ip:${clientIp(req)}`,
  });
}

/**
 * Password checks by a signed-in user (change-password verifies the current one): 10 per
 * minute per verified user, so a stolen access token can't be used to guess the password.
 * Use after requireAuth.
 */
export function signedInPasswordLimiter(limit = 10) {
  return limiter({
    windowMs: 60_000,
    limit,
    key: (req) => `password:${req.auth?.userId ?? `ip:${clientIp(req)}`}`,
  });
}

/**
 * Business signup and its resend-link route (PRD AUTH-10): 5 per hour per IP, on top of the
 * auth limit. Every request counts: the responses are the same whether anything happened.
 */
export function signupRateLimiter(limit = 5) {
  return limiter({ windowMs: 3_600_000, limit, key: (req) => `signup:${clientIp(req)}` });
}

/**
 * Invite resends by a platform owner: 20 per hour each, on top of the per-person wait enforced
 * in platform.service.ts (which also holds across servers). Use after requirePlatformAuth.
 */
export function platformInviteLimiter(limit = 20) {
  return limiter({
    windowMs: 3_600_000,
    limit,
    key: (req) => `platform-invite:${req.platformAdmin?.id ?? `ip:${clientIp(req)}`}`,
    message: 'Too many invites sent in the last hour. Try again later.',
  });
}

/**
 * The refresh cookie routes (refresh, logout) accept browser requests only from the SPA's own
 * origins. SameSite=Strict already keeps the cookie off cross-site requests, but `app.` and a
 * sibling subdomain are the same *site*, so a page on another subdomain could still make the
 * browser send it (forcing a logout or a rotation). Browsers always send Origin on POST, so:
 * - an Origin on the allowlist passes;
 * - any other Origin, including "null" (sandboxed frames, file: pages), gets 403;
 * - no Origin at all means no browser, hence no victim's cookie to abuse: it passes (and stays
 *   subject to every rate limit).
 */
export function allowedOriginOnly(allowedOrigins: readonly string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return (req, _res, next) => {
    const origin = req.headers.origin;
    if (origin !== undefined && !allowed.has(origin)) {
      throw new AppError(403, 'FORBIDDEN', 'Request origin not allowed');
    }
    next();
  };
}

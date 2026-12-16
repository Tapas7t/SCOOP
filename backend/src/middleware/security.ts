import type { CorsOptions } from 'cors';
import { rateLimit } from 'express-rate-limit';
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
    exposedHeaders: ['X-Request-Id', 'RateLimit', 'RateLimit-Policy', 'Retry-After'],
  };
}

/** Global /api limit (PRD §8): 100 requests per minute per IP. */
export function apiRateLimiter(limit = 100) {
  return perMinuteLimiter(limit);
}

/**
 * Auth limit (PRD §8): 10 requests per minute per IP on /api/v1/auth and the platform login.
 * Every request counts, successful ones too: forgot-password always answers 200, so skipping
 * successes would leave it unlimited.
 */
export function authRateLimiter(limit = 10) {
  return perMinuteLimiter(limit);
}

function perMinuteLimiter(limit: number) {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
      res
        .status(429)
        .json(errorBody('RATE_LIMIT_EXCEEDED', 'Too many requests, please try again later'));
    },
  });
}

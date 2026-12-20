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

/**
 * Business signup and its resend-link route (PRD AUTH-10): 5 per hour per IP, on top of the
 * auth limit. Every request counts: the responses are the same whether anything happened.
 */
export function signupRateLimiter(limit = 5) {
  return windowLimiter(limit, 3_600_000);
}

function perMinuteLimiter(limit: number) {
  return windowLimiter(limit, 60_000);
}

function windowLimiter(limit: number, windowMs: number) {
  return rateLimit({
    windowMs,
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

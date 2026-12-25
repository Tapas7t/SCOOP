// Origin lock (zero-cost deployment, change C2). In that setup the browser reaches the API only
// through the web app's own origin (a Vercel rewrite of /api/*), and Vercel adds a secret
// X-Origin-Lock header on the way. Requests that arrive at the API host directly, without the
// secret, are refused here, before CORS, body parsing, rate limits and routing.
//
// - Default deny: only an exact GET or HEAD of /health or /ready passes without the secret.
//   Those answer a status and read no data. Socket.IO (/socket.io/) never reaches Express: it is
//   answered by engine.io on the HTTP server and needs a valid access token there.
// - Two accepted secrets (current and previous) so the secret can be rotated without downtime.
// - Compared as SHA-256 digests with timingSafeEqual: constant time, whatever the input length.
// - The header value is never logged. A refusal logs only why (missing, an unresolved "$NAME"
//   reference, too short, or a different value) and the supplied length, so a misconfigured
//   proxy can be told apart from a wrong secret without revealing either.
//
// Optional hop diagnostic (staging only, ORIGIN_LOCK_HOP_DIAGNOSTIC): for requests that passed
// the lock, logs how many X-Forwarded-For entries arrived and, when the tester supplied the
// SHA-256 of their own public IP, at which position from the right that address appeared.
// That position is the TRUST_PROXY value Express needs. No address is ever logged.
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { errorBody } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

export const ORIGIN_LOCK_HEADER = 'x-origin-lock';
/** What Vercel sends when the environment variable is missing (it keeps the literal text). */
export const UNRESOLVED_SECRET_PREFIX = '$';
export const MIN_SECRET_LENGTH = 32;

const EXEMPT_PATHS = new Set(['/health', '/ready']);
const EXEMPT_METHODS = new Set(['GET', 'HEAD']);

export interface OriginLockConfig {
  /** Accepted secrets: the current one first, optionally the previous one. */
  secrets: readonly string[];
  hopDiagnostic?: {
    /** Lower-case hex SHA-256 of the tester's public IP, or undefined to log counts only. */
    expectedIpSha256: string | undefined;
  };
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/** True for a usable secret: long enough, and not an unresolved "$NAME" placeholder. */
export function isUsableSecret(secret: string): boolean {
  return secret.length >= MIN_SECRET_LENGTH && !secret.startsWith(UNRESOLVED_SECRET_PREFIX);
}

/** The exact unauthenticated exemptions. The raw URL is used, so `/health/../api` is not one. */
export function isExempt(req: Request): boolean {
  if (!EXEMPT_METHODS.has(req.method)) return false;
  const raw = req.originalUrl;
  const path = raw.split('?', 1)[0] ?? raw;
  return EXEMPT_PATHS.has(path);
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function logHops(req: Request, expectedIpSha256: string | undefined): void {
  const header = req.get('x-forwarded-for') ?? '';
  const entries = header
    .split(',')
    .map((e) => e.trim())
    .filter((e) => e.length > 0);
  let clientHopFromRight: number | null = null;
  if (expectedIpSha256 !== undefined) {
    const index = entries.findLastIndex((e) => sha256Hex(e) === expectedIpSha256);
    clientHopFromRight = index === -1 ? null : entries.length - index;
  }
  logger.info('Proxy hop diagnostic', {
    forwardedForEntries: entries.length,
    clientHopFromRight,
    testerIpConfigured: expectedIpSha256 !== undefined,
  });
}

/** Why a request was refused. Never includes the value itself. */
export type OriginLockRefusal = 'missing' | 'unresolved-reference' | 'too-short' | 'mismatch';

function refusalReason(supplied: string | undefined): OriginLockRefusal {
  if (supplied === undefined || supplied.length === 0) return 'missing';
  if (supplied.startsWith(UNRESOLVED_SECRET_PREFIX)) return 'unresolved-reference';
  if (supplied.length < MIN_SECRET_LENGTH) return 'too-short';
  return 'mismatch';
}

export function originLock(config: OriginLockConfig): RequestHandler {
  const usable = config.secrets.filter(isUsableSecret);
  const accepted = usable.map(digest);
  const acceptedLengths = new Set(usable.map((s) => s.length));
  if (accepted.length === 0) {
    throw new Error(
      `originLock needs a secret of at least ${String(MIN_SECRET_LENGTH)} characters`,
    );
  }
  return (req, res, next) => {
    if (isExempt(req)) {
      next();
      return;
    }
    const supplied = req.get(ORIGIN_LOCK_HEADER);
    const ok =
      supplied !== undefined &&
      isUsableSecret(supplied) &&
      accepted.some((secret) => timingSafeEqual(secret, digest(supplied)));
    if (!ok) {
      logger.warn('Origin lock rejected a request', {
        requestId: req.id,
        method: req.method,
        headerPresent: supplied !== undefined,
        reason: refusalReason(supplied),
        suppliedLength: supplied?.length ?? 0,
        lengthMatchesSecret: supplied !== undefined && acceptedLengths.has(supplied.length),
      });
      res.status(403).json(errorBody('FORBIDDEN', 'Forbidden'));
      return;
    }
    if (config.hopDiagnostic) logHops(req, config.hopDiagnostic.expectedIpSha256);
    next();
  };
}

/** Responses from the API must never be stored by a browser, proxy or CDN (change C6). */
export function noStore(): RequestHandler {
  return (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  };
}

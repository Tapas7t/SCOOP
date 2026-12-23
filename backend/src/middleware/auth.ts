// Authentication and authorisation guards.
// Order on protected routes (PRD §6): requireAuth → tenantContext → roleGuard → validate → controller.
import type { Request, RequestHandler } from 'express';
import type { AuthContext, RequestMeta } from '../modules/auth/auth.service.js';
import { verifyPlatformAccessToken, verifyTenantAccessToken } from '../modules/auth/tokens.js';
import { PlatformAdmin } from '../modules/platform/platformAdmin.model.js';
import type { UserRole } from '../modules/users/user.roles.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

function bearerToken(req: Request): string {
  const header = req.get('authorization');
  const match = header === undefined ? null : /^Bearer ([A-Za-z0-9._~+/-]+=*)$/.exec(header);
  const token = match?.[1];
  if (token === undefined) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  return token;
}

/** Verifies a TENANT access token (401 UNAUTHORIZED / TOKEN_EXPIRED / TOKEN_INVALID). */
export function requireAuth(accessTokenSecret: string): RequestHandler {
  return (req, _res, next) => {
    const claims = verifyTenantAccessToken(bearerToken(req), accessTokenSecret);
    req.auth = {
      userId: claims.sub,
      tenantId: claims.tenantId,
      role: claims.role,
      sessionId: claims.sid,
    };
    next();
  };
}

/**
 * Checks a PLATFORM access token. Tenant tokens fail here (different secret and audience).
 * The token only says who signed in; the database says whether they may still act. An owner who
 * was removed or deactivated, or whose tokens were revoked since, is refused at once.
 */
export async function checkPlatformToken(token: string, secret: string, requestId?: string) {
  const claims = verifyPlatformAccessToken(token, secret);
  const admin = await PlatformAdmin.findById(claims.adminId);
  if (admin?.status === 'active' && admin.tokenVersion === claims.tokenVersion) {
    return { ...claims, admin };
  }
  logger.warn('Platform access refused', {
    requestId,
    adminId: claims.adminId,
    reason: admin === null ? 'removed' : admin.status !== 'active' ? 'deactivated' : 'revoked',
  });
  throw new AppError(401, 'TOKEN_INVALID', 'Access token is invalid');
}

/** Every platform route except sign-in and session restore: the token from the bearer header. */
export function requirePlatformAuth(platformTokenSecret: string): RequestHandler {
  return async (req, _res, next) => {
    const claims = await checkPlatformToken(bearerToken(req), platformTokenSecret, req.id);
    req.platformAdmin = { id: claims.adminId, tokenVersion: claims.tokenVersion };
    next();
  };
}

/** 403 FORBIDDEN unless the caller's role is one of `roles`. Use after requireAuth. */
export function roleGuard(...roles: UserRole[]): RequestHandler {
  const allowed = new Set<UserRole>(roles);
  return (req, _res, next) => {
    if (req.auth === undefined) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    if (!allowed.has(req.auth.role)) {
      throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions');
    }
    next();
  };
}

/** The verified caller; for handlers mounted behind requireAuth. */
export function getAuth(req: Request): AuthContext {
  if (req.auth === undefined) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  return req.auth;
}

export function getPlatformAdmin(req: Request): { id: string; tokenVersion: number } {
  if (req.platformAdmin === undefined) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.platformAdmin;
}

export function getPlatformAdminId(req: Request): string {
  return getPlatformAdmin(req).id;
}

export function requestMeta(req: Request): RequestMeta {
  return { ip: req.ip ?? null, userAgent: req.get('user-agent')?.slice(0, 256) ?? null };
}

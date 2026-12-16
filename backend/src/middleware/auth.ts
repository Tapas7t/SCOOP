// Authentication and authorisation guards.
// Order on protected routes (PRD §6): requireAuth → tenantContext → roleGuard → validate → controller.
import type { Request, RequestHandler } from 'express';
import type { AuthContext, RequestMeta } from '../modules/auth/auth.service.js';
import { verifyPlatformAccessToken, verifyTenantAccessToken } from '../modules/auth/tokens.js';
import type { UserRole } from '../modules/users/user.roles.js';
import { AppError } from '../utils/AppError.js';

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

/** Verifies a PLATFORM access token. Tenant tokens fail here (different secret and audience). */
export function requirePlatformAuth(platformTokenSecret: string): RequestHandler {
  return (req, _res, next) => {
    const { adminId } = verifyPlatformAccessToken(bearerToken(req), platformTokenSecret);
    req.platformAdmin = { id: adminId };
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

export function getPlatformAdminId(req: Request): string {
  if (req.platformAdmin === undefined) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.platformAdmin.id;
}

export function requestMeta(req: Request): RequestMeta {
  return { ip: req.ip ?? null, userAgent: req.get('user-agent')?.slice(0, 256) ?? null };
}

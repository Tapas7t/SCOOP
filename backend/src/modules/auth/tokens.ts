// Opaque tokens (refresh, invite, reset) and access JWTs.
//
// Opaque tokens: 32 random bytes, sent to the client once, stored only as a SHA-256 hash and
// looked up by that hash (no string comparison in app code, so nothing to time).
//
// JWTs: HS256 only. Tenant and platform tokens use DIFFERENT secrets and audiences, so a token
// of one kind fails verification on the other kind's routes.
import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { AppError } from '../../utils/AppError.js';
import { USER_ROLES, type UserRole } from '../users/user.roles.js';

const ISSUER = 'scoop-api';
const TENANT_AUDIENCE = 'scoop:tenant';
const PLATFORM_AUDIENCE = 'scoop:platform';

export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

const objectId = z.string().regex(/^[0-9a-f]{24}$/);

export interface TenantTokenClaims {
  /** User id */
  sub: string;
  tenantId: string;
  role: UserRole;
  /** Session id: lets GET /auth/sessions mark the current session. */
  sid: string;
}

const tenantClaimsSchema = z.object({
  sub: objectId,
  tenantId: objectId,
  role: z.enum(USER_ROLES),
  sid: objectId,
  typ: z.literal('tenant'),
});

export interface PlatformTokenClaims {
  adminId: string;
  /** PlatformAdmin.tokenVersion when the token was issued; a later version revokes it. */
  tokenVersion: number;
}

export interface VerifiedPlatformToken extends PlatformTokenClaims {
  expiresAt: Date;
}

// `ver` is required: tokens from before it existed are refused, and the owner signs in again.
const platformClaimsSchema = z.object({
  sub: objectId,
  typ: z.literal('platform'),
  ver: z.number().int().min(0),
  exp: z.number(),
});

export function signTenantAccessToken(
  claims: TenantTokenClaims,
  secret: string,
  ttlSeconds: number,
): string {
  return jwt.sign(
    { tenantId: claims.tenantId, role: claims.role, sid: claims.sid, typ: 'tenant' },
    secret,
    {
      algorithm: 'HS256',
      expiresIn: ttlSeconds,
      audience: TENANT_AUDIENCE,
      issuer: ISSUER,
      subject: claims.sub,
    },
  );
}

export function signPlatformAccessToken(
  claims: PlatformTokenClaims,
  secret: string,
  ttlSeconds: number,
): string {
  return jwt.sign({ typ: 'platform', ver: claims.tokenVersion }, secret, {
    algorithm: 'HS256',
    expiresIn: ttlSeconds,
    audience: PLATFORM_AUDIENCE,
    issuer: ISSUER,
    subject: claims.adminId,
  });
}

export function verifyTenantAccessToken(token: string, secret: string): TenantTokenClaims {
  const parsed = tenantClaimsSchema.safeParse(verifyJwt(token, secret, TENANT_AUDIENCE));
  if (!parsed.success) throw tokenInvalid();
  const { sub, tenantId, role, sid } = parsed.data;
  return { sub, tenantId, role, sid };
}

export function verifyPlatformAccessToken(token: string, secret: string): VerifiedPlatformToken {
  const parsed = platformClaimsSchema.safeParse(verifyJwt(token, secret, PLATFORM_AUDIENCE));
  if (!parsed.success) throw tokenInvalid();
  const { sub, ver, exp } = parsed.data;
  return { adminId: sub, tokenVersion: ver, expiresAt: new Date(exp * 1000) };
}

function verifyJwt(token: string, secret: string, audience: string): unknown {
  try {
    // jsonwebtoken checks the signature before expiry, so a forged expired token is INVALID.
    return jwt.verify(token, secret, { algorithms: ['HS256'], audience, issuer: ISSUER });
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      throw new AppError(401, 'TOKEN_EXPIRED', 'Access token expired');
    }
    throw tokenInvalid();
  }
}

function tokenInvalid(): AppError {
  return new AppError(401, 'TOKEN_INVALID', 'Access token is invalid');
}

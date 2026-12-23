// Test fixtures for tenant features: businesses, users and access tokens without going
// through login (tenantContext still checks the user, the business and the token's session in
// the database, so every fixture token belongs to a real, live session).
import { PlatformAdmin } from '../modules/platform/platformAdmin.model.js';
import { Types } from 'mongoose';
import type request from 'supertest';
import { runWithTenant } from '../db/tenantContext.js';
import { Session } from '../modules/auth/session.model.js';
import {
  signPlatformAccessToken,
  generateToken,
  hashToken,
  signTenantAccessToken,
} from '../modules/auth/tokens.js';
import { Tenant, type TenantDocument } from '../modules/tenants/tenant.model.js';
import { User, type UserDocument } from '../modules/users/user.model.js';
import type { UserRole } from '../modules/users/user.roles.js';
import { TEST_AUTH_CONFIG } from './testApp.js';

export interface TestUser {
  user: UserDocument;
  id: string;
  token: string;
  headers: { Authorization: string };
  /** The sign-in session the token belongs to. */
  sessionId: string;
}

/** A live sign-in session for `user` (as login creates), returning its id. */
export async function startSession(user: UserDocument): Promise<string> {
  const session = await runWithTenant(
    { tenantId: user.tenantId.toString(), userId: null, role: 'system' },
    () =>
      Session.create({
        userId: user._id,
        refreshTokenHash: hashToken(generateToken()),
        expiresAt: new Date(Date.now() + TEST_AUTH_CONFIG.refreshTokenTtlMs),
      }),
  );
  return session.id;
}

/** An access token for `user` in the given session (as login and refresh sign them). */
export function tokenFor(user: UserDocument, sessionId: string, ttlSeconds = 900): string {
  return signTenantAccessToken(
    { sub: user.id, tenantId: user.tenantId.toString(), role: user.role, sid: sessionId },
    TEST_AUTH_CONFIG.accessTokenSecret,
    ttlSeconds,
  );
}

export async function makeTenant(name: string): Promise<TenantDocument> {
  const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${new Types.ObjectId().toString().slice(-6)}`;
  return Tenant.create({ name, slug });
}

export async function makeMember(
  tenant: TenantDocument,
  email: string,
  role: UserRole,
  status: 'active' | 'invited' | 'deactivated' = 'active',
): Promise<TestUser> {
  const user = await runWithTenant({ tenantId: tenant.id, userId: null, role: 'system' }, () =>
    User.create({ name: email.split('@')[0] ?? 'User', email, role, status }),
  );
  const sessionId = await startSession(user);
  const token = tokenFor(user, sessionId);
  return { user, id: user.id, token, headers: { Authorization: `Bearer ${token}` }, sessionId };
}

/** Run model calls as the system inside a tenant (for assertions). */
export function inTenant<T>(tenant: TenantDocument, fn: () => T) {
  return runWithTenant({ tenantId: tenant.id, userId: null, role: 'system' }, fn);
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- typed view of a JSON body
export function dataOf<T>(res: request.Response): T {
  return (res.body as { data: T }).data;
}

export function errorOf(res: request.Response): {
  code?: string;
  fields?: Record<string, string[]>;
  details?: Record<string, unknown>;
} {
  return (res.body as { error?: ReturnType<typeof errorOf> }).error ?? {};
}

export function paginationOf(res: request.Response): Record<string, unknown> {
  return (res.body as { pagination: Record<string, unknown> }).pagination;
}

/** A platform owner and an access token for them (sign-in itself: platform.test.ts). */
export async function makePlatformOwner(email: string) {
  const admin = await PlatformAdmin.create({ email, name: 'Owner', passwordHash: 'not-a-hash' });
  const token = signPlatformAccessToken(
    { adminId: admin.id, tokenVersion: admin.tokenVersion },
    TEST_AUTH_CONFIG.platformTokenSecret,
    900,
  );
  return { id: admin.id, email, token };
}

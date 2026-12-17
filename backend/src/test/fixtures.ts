// Test fixtures for tenant features: businesses, users and access tokens without going
// through login (tenantContext still checks the user and business in the database).
import { Types } from 'mongoose';
import type request from 'supertest';
import { runWithTenant } from '../db/tenantContext.js';
import { signTenantAccessToken } from '../modules/auth/tokens.js';
import { Tenant, type TenantDocument } from '../modules/tenants/tenant.model.js';
import { User, type UserDocument } from '../modules/users/user.model.js';
import type { UserRole } from '../modules/users/user.roles.js';
import { TEST_AUTH_CONFIG } from './testApp.js';

export interface TestUser {
  user: UserDocument;
  id: string;
  token: string;
  headers: { Authorization: string };
}

export function tokenFor(user: UserDocument): string {
  return signTenantAccessToken(
    {
      sub: user.id,
      tenantId: user.tenantId.toString(),
      role: user.role,
      sid: new Types.ObjectId().toString(),
    },
    TEST_AUTH_CONFIG.accessTokenSecret,
    900,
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
  const token = tokenFor(user);
  return { user, id: user.id, token, headers: { Authorization: `Bearer ${token}` } };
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

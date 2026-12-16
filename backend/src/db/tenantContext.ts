// Per-request tenant context (PRD §5 isolation rules 1, 2 and 6).
// The tenantScope plugin reads this to scope every query on tenant-owned models.
// Code paths that are deliberately cross-tenant (login lookup by email, platform owner
// actions, cron jobs iterating tenants) must say so with withoutTenantScope(reason, fn).
import { AsyncLocalStorage } from 'node:async_hooks';
import { Types } from 'mongoose';
import type { UserRole } from '../modules/users/user.roles.js';
import { logger } from '../utils/logger.js';

export interface TenantContext {
  tenantId: string;
  /** null for system work inside a tenant (e.g. a cron job acting for that tenant). */
  userId: string | null;
  role: UserRole | 'system';
}

type Scope =
  { kind: 'tenant'; context: Readonly<TenantContext> } | { kind: 'unscoped'; reason: string };

const storage = new AsyncLocalStorage<Scope>();

/**
 * Runs fn in the store and awaits its result INSIDE the context. Mongoose queries and
 * aggregates are lazy thenables that execute when awaited; if fn returned one and the caller
 * awaited it after we left storage.run, it would run with no context. Awaiting here makes
 * `runWithTenant(ctx, () => User.find())` safe. Hence both helpers always return a Promise.
 */
function runInScope<T>(scope: Scope, fn: () => T): Promise<Awaited<T>> {
  return storage.run(scope, async (): Promise<Awaited<T>> => await fn());
}

/** Runs fn with queries on tenant-owned models scoped to ctx.tenantId. */
export function runWithTenant<T>(ctx: TenantContext, fn: () => T): Promise<Awaited<T>> {
  if (!/^[0-9a-fA-F]{24}$/.test(ctx.tenantId) || !Types.ObjectId.isValid(ctx.tenantId)) {
    throw new Error('runWithTenant: tenantId must be a 24-character hex ObjectId');
  }
  return runInScope({ kind: 'tenant', context: Object.freeze({ ...ctx }) }, fn);
}

/** The current tenant context, or undefined outside runWithTenant (or inside withoutTenantScope). */
export function getTenantContext(): Readonly<TenantContext> | undefined {
  const scope = storage.getStore();
  return scope?.kind === 'tenant' ? scope.context : undefined;
}

/**
 * Escape hatch for platform-level work only. Logs the reason so every bypass is auditable.
 * Queries inside fn see every tenant's data.
 */
export function withoutTenantScope<T>(reason: string, fn: () => T): Promise<Awaited<T>> {
  if (reason.trim().length === 0) throw new Error('withoutTenantScope requires a reason');
  logger.info('Tenant scope bypassed', { reason });
  return runInScope({ kind: 'unscoped', reason }, fn);
}

/** Used by the tenantScope plugin: the scope in effect for the current async call chain. */
export function currentScope(): Scope | undefined {
  return storage.getStore();
}

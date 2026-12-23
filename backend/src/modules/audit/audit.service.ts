import type { Types } from 'mongoose';
import { withoutTenantScope } from '../../db/tenantContext.js';
import { AuditLog } from './auditLog.model.js';

export interface PlatformAuditEntry {
  adminId: string;
  action: string;
  /** The tenant the action concerns, or null for platform-level actions such as login. */
  tenantId: Types.ObjectId | string | null;
  target?: { type: string; id: Types.ObjectId | string };
  meta?: Record<string, unknown>;
  ip?: string | null;
}

/** Writes a platform-owner audit entry. Throws on failure: an action must not go unaudited. */
export async function recordPlatformAudit(entry: PlatformAuditEntry): Promise<void> {
  await withoutTenantScope(`platform audit: ${entry.action}`, () =>
    AuditLog.create({
      tenantId: entry.tenantId,
      actorType: 'platform',
      actorId: entry.adminId,
      action: entry.action,
      target: entry.target ?? { type: null, id: null },
      meta: entry.meta ?? {},
      ip: entry.ip ?? null,
    }),
  );
}

/** Writes an entry for something done on the server itself, e.g. by a maintenance script. */
export async function recordSystemAudit(entry: {
  action: string;
  target: { type: string; id: Types.ObjectId | string };
  meta?: Record<string, unknown>;
}): Promise<void> {
  await withoutTenantScope(`system audit: ${entry.action}`, () =>
    AuditLog.create({
      tenantId: null,
      actorType: 'system',
      action: entry.action,
      target: entry.target,
      meta: entry.meta ?? {},
    }),
  );
}

export interface UserAuditEntry {
  /** The tenant user who did it (an admin, for team changes). */
  actorId: string;
  action: string;
  target?: { type: string; id: Types.ObjectId | string };
  meta?: Record<string, unknown>;
  ip?: string | null;
}

/** Writes an admin audit entry (PRD ACT-3). Must run inside the tenant's context. */
export async function recordUserAudit(entry: UserAuditEntry): Promise<void> {
  await AuditLog.create({
    actorType: 'user',
    actorId: entry.actorId,
    action: entry.action,
    target: entry.target ?? { type: null, id: null },
    meta: entry.meta ?? {},
    ip: entry.ip ?? null,
  });
}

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

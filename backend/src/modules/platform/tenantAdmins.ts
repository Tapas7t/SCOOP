// The admins of each business, for the platform owner. The source of truth is the User records
// with role 'admin' in that business; Tenant.signup.ownerUserId only says who signed up.
import type { Types } from 'mongoose';
import { withoutTenantScope } from '../../db/tenantContext.js';
import { AuditLog } from '../audit/auditLog.model.js';
import {
  describeInvitation,
  type InvitationView,
  type LegacyInvitation,
} from '../auth/invitation.js';
import { INVITE_TTL_HOURS } from '../auth/invite.model.js';
import { User, type UserDocument } from '../users/user.model.js';
import type { UserStatus } from '../users/user.roles.js';

export interface TenantAdminView {
  id: string;
  name: string;
  email: string | null;
  status: UserStatus;
  invitation: InvitationView | null;
}

const INVITE_ACTIONS = ['tenant.create', 'user.invite', 'user.invite_resend'];

/** Named fields only, so nothing private can slip into a response. */
function tenantAdminView(user: UserDocument, legacy?: LegacyInvitation): TenantAdminView {
  return {
    id: user.id,
    name: user.name,
    email: user.email ?? null,
    status: user.status,
    invitation: describeInvitation(user, legacy),
  };
}

/** Invitations sent before User.invitation existed: the audit log recorded each send. */
async function legacyInvitations(admins: UserDocument[]): Promise<Map<string, LegacyInvitation>> {
  const found = new Map<string, LegacyInvitation>();
  const ids = new Set(admins.filter((a) => !a.invitation?.attemptAt).map((a) => a.id));
  if (ids.size === 0) return found;
  const tenantIds = admins.filter((a) => ids.has(a.id)).map((a) => a.tenantId);
  const entries = await AuditLog.find({
    tenantId: { $in: tenantIds },
    action: { $in: INVITE_ACTIONS },
    'meta.inviteEmailSent': { $type: 'bool' },
  })
    .select('action target meta createdAt')
    .sort({ createdAt: 1 })
    .lean();
  for (const entry of entries) {
    const meta = entry.meta as { adminUserId?: unknown; inviteEmailSent: boolean };
    const userId =
      entry.action === 'tenant.create' ? String(meta.adminUserId) : String(entry.target?.id);
    if (!ids.has(userId)) continue;
    found.set(userId, {
      createdAt: entry.createdAt,
      emailSent: meta.inviteEmailSent,
      expiresAt: new Date(entry.createdAt.getTime() + INVITE_TTL_HOURS * 3_600_000),
    });
  }
  return found;
}

/** Admins per business id: oldest first, deactivated ones last. */
export async function tenantAdmins(
  tenantIds: Types.ObjectId[],
): Promise<Map<string, TenantAdminView[]>> {
  const byTenant = new Map<string, TenantAdminView[]>();
  if (tenantIds.length === 0) return byTenant;
  await withoutTenantScope('platform: admins of the listed businesses', async () => {
    const admins = await User.find({ tenantId: { $in: tenantIds }, role: 'admin' })
      .select('tenantId name email status +invitation')
      .sort({ createdAt: 1, _id: 1 });
    const legacy = await legacyInvitations(admins);
    const last = (u: UserDocument) => Number(u.status === 'deactivated');
    for (const admin of admins.toSorted((a, b) => last(a) - last(b))) {
      const key = admin.tenantId.toString();
      const list = byTenant.get(key) ?? [];
      list.push(tenantAdminView(admin, legacy.get(admin.id)));
      byTenant.set(key, list);
    }
  });
  return byTenant;
}

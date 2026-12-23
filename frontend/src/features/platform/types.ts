// Mirrors backend/src/modules/platform (platform.service.ts responses).
import type { Industry } from '../auth/types';
export type TenantStatus = 'pending' | 'active' | 'suspended' | 'rejected' | 'deleted';

export type SignupMode = 'approval' | 'open' | 'closed';

/** Self-serve signup details (PRD AUTH-10); null for businesses created here. */
export interface TenantSignup {
  emailVerified: boolean;
  decidedAt: string | null;
  rejectionReason: string | null;
  owner: { name: string; email: string | null; phone: string | null } | null;
}

export interface PlatformAdmin {
  _id: string;
  name: string;
  email: string;
  lastLoginAt: string | null;
}

export interface UserCounts {
  total: number;
  admins: number;
  agents: number;
  active: number;
  invited: number;
  deactivated: number;
}

export type InvitationStatus =
  'not_sent' | 'pending' | 'failed' | 'expired' | 'accepted' | 'cancelled';

/** The latest invitation email, apart from whether the account itself is active. */
export interface Invitation {
  status: InvitationStatus;
  createdAt: string | null;
  /** When the email service took the message: not proof that it arrived. */
  sentAt: string | null;
  expiresAt: string | null;
  acceptedAt: string | null;
  failureReason:
    | 'service_refused'
    | 'service_busy'
    | 'message_refused'
    | 'timeout'
    | 'unreachable'
    | 'unknown'
    | null;
}

export interface TenantAdmin {
  id: string;
  name: string;
  email: string | null;
  status: 'invited' | 'active' | 'deactivated';
  /** null: never invited by email (they signed up themselves). */
  invitation: Invitation | null;
}

export interface TenantListItem {
  id: string;
  name: string;
  slug: string;
  status: TenantStatus;
  timezone: string;
  country: string;
  currency: string;
  industry?: Industry;
  usage: { agents: number; leads: number; lastActiveAt: string | null };
  createdAt: string;
  userCounts: UserCounts;
  /** Oldest first; deactivated ones last. Absent from a backend older than this page. */
  admins?: TenantAdmin[];
  signup?: TenantSignup | null;
}

/** An approval or rejection: the business as it is now, and whether its owner was emailed. */
export interface DecisionResult {
  tenant: Pick<TenantListItem, 'id' | 'status'>;
  emailSent: boolean;
}

export interface CreateTenantInput {
  name: string;
  country: string;
  currency: string;
  timezone: string;
  adminName: string;
  adminEmail: string;
  industry: Industry;
}

export interface InviteResult {
  admin: TenantAdmin & { email: string };
  inviteEmailSent: boolean;
  /** false: the email result stands, but its audit entry could not be written. Absent: not reported. */
  auditRecorded?: boolean;
}

export interface CreateTenantResult extends InviteResult {
  tenant: Omit<TenantListItem, 'userCounts' | 'admins'>;
}

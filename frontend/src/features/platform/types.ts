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
  signup?: TenantSignup | null;
}

export interface CreateTenantInput {
  name: string;
  timezone: string;
  adminName: string;
  adminEmail: string;
  industry: Industry;
}

export interface CreateTenantResult {
  tenant: Omit<TenantListItem, 'userCounts'>;
  admin: { id: string; name: string; email: string; role: 'admin'; status: 'invited' };
  inviteEmailSent: boolean;
}

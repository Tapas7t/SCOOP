// Mirrors backend/src/modules/platform (platform.service.ts responses).
export type TenantStatus = 'active' | 'suspended' | 'deleted';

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
  usage: { agents: number; leads: number; lastActiveAt: string | null };
  createdAt: string;
  userCounts: UserCounts;
}

export interface CreateTenantInput {
  name: string;
  timezone: string;
  adminName: string;
  adminEmail: string;
}

export interface CreateTenantResult {
  tenant: Omit<TenantListItem, 'userCounts'>;
  admin: { id: string; name: string; email: string; role: 'admin'; status: 'invited' };
  inviteEmailSent: boolean;
}

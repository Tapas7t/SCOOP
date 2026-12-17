// Mirrors GET /api/v1/users/me (backend users.routes.ts).
export type UserRole = 'admin' | 'agent';

export interface TenantSummary {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  country: string;
  currency: string;
  /** Business lists (PRD SET-2): lost reasons for closing leads, known lead sources. */
  lostReasons: string[];
  leadSources: string[];
}

export interface EmailPrefs {
  followUpReminders: boolean;
  dailyDigest: boolean;
}

export interface CurrentUser {
  _id: string;
  tenantId: string;
  name: string;
  email: string;
  phone: string | null;
  role: UserRole;
  status: 'invited' | 'active' | 'deactivated';
  availability: 'available' | 'away';
  leadCap: number | null;
  /** Emails the user can turn off (PRD FUP-3, FUP-4). */
  emailPrefs: EmailPrefs;
  createdAt: string;
  updatedAt: string;
  tenant: TenantSummary;
}

/** Where each role lands after login. */
export function homePathFor(role: UserRole): string {
  return role === 'admin' ? '/admin' : '/agent';
}

/** True when `path` is inside the area the role may use (for redirect-after-login). */
export function canVisit(role: UserRole, path: string): boolean {
  const home = homePathFor(role);
  return path === home || path.startsWith(`${home}/`);
}

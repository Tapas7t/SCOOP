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
  industry?: Industry;
  /** PRD SET-6: whether Won asks for an amount, and what the amount is called. */
  dealValue?: DealValueSettings;
  /** A public demo business (zero-cost deployment, C8): data resets nightly. */
  demo?: boolean;
}

export type Industry = 'real_estate' | 'education' | 'insurance' | 'finance' | 'other';

export interface DealValueSettings {
  enabled: boolean;
  label: string;
}

/** Older sessions (and test fixtures) may not carry dealValue: on, "Deal value". */
export function dealValueOf(tenant: Pick<TenantSummary, 'dealValue'> | undefined) {
  return tenant?.dealValue ?? { enabled: true, label: 'Deal value' };
}

export interface EmailPrefs {
  followUpReminders: boolean;
  dailyDigest: boolean;
}

export interface CurrentUser {
  _id: string;
  tenantId: string;
  name: string;
  /** Null for members an admin created with a temporary password and no email (TEAM-6). */
  email: string | null;
  phone: string | null;
  role: UserRole;
  /** Temporary password: must set their own before anything else (TEAM-6). */
  mustChangePassword?: boolean;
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

// Mirrors GET /api/v1/users/me (backend users.routes.ts).
export type UserRole = 'admin' | 'agent';

export interface TenantSummary {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  country: string;
  currency: string;
}

export interface CurrentUser {
  _id: string;
  tenantId: string;
  name: string;
  email: string;
  role: UserRole;
  status: 'invited' | 'active' | 'deactivated';
  availability: 'available' | 'away';
  leadCap: number | null;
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

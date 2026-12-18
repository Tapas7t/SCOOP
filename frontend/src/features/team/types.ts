import type { UserRole } from '../auth/types';

export interface TeamMember {
  id: string;
  name: string;
  /** Null for members created with a temporary password and no email (TEAM-6). */
  email: string | null;
  phone: string | null;
  role: UserRole;
  status: 'invited' | 'active' | 'deactivated';
  availability: 'available' | 'away';
  leadCap: number | null;
  openLeads: number;
  /** Created with a temporary password and hasn't logged in to change it yet. */
  mustChangePassword?: boolean;
  createdAt: string;
}

export interface TeamQuery {
  page: number;
  limit: number;
  role?: UserRole;
  status?: TeamMember['status'];
  search?: string;
}

export interface UpdateMemberInput {
  name?: string;
  phone?: string | null;
  role?: UserRole;
  leadCap?: number | null;
  availability?: TeamMember['availability'];
}

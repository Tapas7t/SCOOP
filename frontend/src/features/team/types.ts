import type { UserRole } from '../auth/types';

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: UserRole;
  status: 'invited' | 'active' | 'deactivated';
  availability: 'available' | 'away';
  leadCap: number | null;
  openLeads: number;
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

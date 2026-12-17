// Lead lifecycle (PRD §3, WORK-4..WORK-6). Pure rules, shared by the service and tests.
import type { UserRole } from '../users/user.roles.js';

export const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'won', 'lost'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const OPEN_STATUSES: readonly LeadStatus[] = ['new', 'contacted', 'qualified'];
export const CLOSED_STATUSES: readonly LeadStatus[] = ['won', 'lost'];

export const LEAD_FLAGS = ['overdue', 'stale', 'needsAssignment'] as const;
export type LeadFlag = (typeof LEAD_FLAGS)[number];

/** Quick-log outcomes after a call or WhatsApp (WORK-4). */
export const CONTACT_OUTCOMES = [
  'no_answer',
  'busy',
  'call_back_later',
  'interested',
  'not_interested',
  'wrong_number',
] as const;
export type ContactOutcome = (typeof CONTACT_OUTCOMES)[number];

export const NOTE_MAX_LENGTH = 2000; // WORK-7

/**
 * Allowed moves. New → Contacted → Qualified → Won / Lost; Contacted can close directly.
 * Won / Lost → Contacted is a reopen, admins only.
 */
const TRANSITIONS: Record<LeadStatus, readonly LeadStatus[]> = {
  new: ['contacted'],
  contacted: ['qualified', 'won', 'lost'],
  qualified: ['won', 'lost'],
  won: ['contacted'],
  lost: ['contacted'],
};

export function isReopen(from: LeadStatus, to: LeadStatus): boolean {
  return CLOSED_STATUSES.includes(from) && to === 'contacted';
}

/** null when the move is allowed, otherwise the reason it isn't. */
export function transitionError(from: LeadStatus, to: LeadStatus, role: UserRole): string | null {
  if (from === to) return `The lead is already ${to}`;
  if (!TRANSITIONS[from].includes(to)) return `A ${from} lead can't move to ${to}`;
  if (isReopen(from, to) && role !== 'admin') return 'Only an admin can reopen a closed lead';
  return null;
}

// Mirrors backend/src/modules/leads (leadView / activityView).
export type LeadStatus = 'new' | 'contacted' | 'qualified' | 'won' | 'lost';
export type ContactOutcome =
  'no_answer' | 'busy' | 'call_back_later' | 'interested' | 'not_interested' | 'wrong_number';

export interface PersonRef {
  id: string;
  name: string;
}

export interface Lead {
  id: string;
  name: string;
  phoneE164: string | null;
  email: string | null;
  city: string | null;
  source: string | null;
  extra: Record<string, string>;
  status: LeadStatus;
  lostReason: string | null;
  /** Paise. */
  wonValue: number | null;
  assignedTo: string | null;
  assignee: PersonRef | null;
  assignedAt: string | null;
  firstContactAt: string | null;
  lastActivityAt: string | null;
  nextFollowUpAt: string | null;
  closedAt: string | null;
  flags: { overdue: boolean; stale: boolean; needsAssignment: boolean };
  doNotCall: boolean;
  /** Newest note (one-line preview, 140 chars max); the full note is in the history. */
  lastNote: { text: string; by: PersonRef | null; at: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface Activity {
  id: string;
  type:
    | 'created'
    | 'imported'
    | 'assigned'
    | 'reassigned'
    | 'unassigned'
    | 'status_changed'
    | 'call'
    | 'whatsapp'
    | 'note'
    | 'follow_up_set'
    | 'follow_up_done'
    | 'flagged'
    | 'edited'
    | 'deleted';
  payload: Record<string, unknown>;
  actor: PersonRef | null;
  fromUser: PersonRef | null;
  toUser: PersonRef | null;
  /** Set when the note on this entry was deleted (payload.noteDeletedAt says when). */
  noteDeletedBy: PersonRef | null;
  createdAt: string;
}

export interface LeadQuery {
  page: number;
  limit: number;
  status?: string;
  source?: string;
  lostReason?: string;
  assignedTo?: string;
  /** Owner at the first contact / when it closed: an agent id or "unassigned". */
  firstContactOwner?: string;
  closedOwner?: string;
  flags?: string;
  search?: string;
  followUpDueBefore?: string;
  sort?: LeadSort;
  from?: string;
  to?: string;
  dateField?: 'createdAt' | 'closedAt';
  reached?: 'contacted' | 'qualified';
  /** Leads with a note in the last 24 hours. */
  recentNote?: 'true';
}

export type LeadSort =
  | 'newest'
  | 'oldest'
  | 'followUp'
  | 'followUpLatest'
  | 'recentActivity'
  | 'leastRecentActivity'
  | 'name'
  | 'nameDesc'
  | 'latestNote';

export interface LeadInput {
  name?: string;
  phone?: string | null;
  email?: string | null;
  city?: string | null;
  source?: string | null;
  doNotCall?: boolean;
  assignedTo?: string | null;
}

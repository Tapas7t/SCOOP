// Client copy of the lifecycle (backend lead.rules.ts) so we only offer allowed moves.
// The server still decides.
import type { UserRole } from '../auth/types';
import type { Activity, ContactOutcome, LeadStatus } from './types';

export { STATUS_LABEL } from '../../lib/status';

export const OPEN_STATUSES: LeadStatus[] = ['new', 'contacted', 'qualified'];

/** How long a note counts as new (backend RECENT_NOTE_HOURS). */
export const RECENT_NOTE_HOURS = 24;

/** The author can edit or delete their note this long after writing it (backend rule). */
export const NOTE_EDIT_MINUTES = 15;

function noteIsYoursAndFresh(a: Activity, userId: string, now: number): boolean {
  return (
    a.actor?.id === userId && now - new Date(a.createdAt).getTime() < NOTE_EDIT_MINUTES * 60_000
  );
}

/** Only the author, in the first 15 minutes. */
export function canEditNote(a: Activity, user: { id: string }, now: number = Date.now()): boolean {
  return noteIsYoursAndFresh(a, user.id, now);
}

/** The author in the first 15 minutes, or any admin at any time. */
export function canDeleteNote(
  a: Activity,
  user: { id: string; role: UserRole },
  now: number = Date.now(),
): boolean {
  return user.role === 'admin' || noteIsYoursAndFresh(a, user.id, now);
}

export function isRecentNote(at: string, now: number = Date.now()): boolean {
  return now - new Date(at).getTime() < RECENT_NOTE_HOURS * 3_600_000;
}

const TRANSITIONS: Record<LeadStatus, LeadStatus[]> = {
  new: ['contacted'],
  contacted: ['qualified', 'won', 'lost'],
  qualified: ['won', 'lost'],
  won: ['contacted'],
  lost: ['contacted'],
};

export function nextStatuses(from: LeadStatus, role: UserRole): LeadStatus[] {
  const closed = from === 'won' || from === 'lost';
  if (closed && role !== 'admin') return [];
  return TRANSITIONS[from];
}

export const OUTCOMES: { value: ContactOutcome; label: string }[] = [
  { value: 'no_answer', label: 'No answer' },
  { value: 'busy', label: 'Busy' },
  { value: 'call_back_later', label: 'Call back later' },
  { value: 'interested', label: 'Interested' },
  { value: 'not_interested', label: 'Not interested' },
  { value: 'wrong_number', label: 'Wrong number' },
];

export function outcomeLabel(value: unknown): string {
  return OUTCOMES.find((o) => o.value === value)?.label ?? String(value);
}

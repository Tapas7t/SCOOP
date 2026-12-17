// Client copy of the lifecycle (backend lead.rules.ts) so we only offer allowed moves.
// The server still decides.
import type { UserRole } from '../auth/types';
import type { ContactOutcome, LeadStatus } from './types';

export { STATUS_LABEL } from '../../lib/status';

export const OPEN_STATUSES: LeadStatus[] = ['new', 'contacted', 'qualified'];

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

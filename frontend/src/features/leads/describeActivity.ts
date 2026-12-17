import { formatDateTime, formatMoney } from '../../lib/format';
import { outcomeLabel, STATUS_LABEL } from './rules';
import type { Activity, LeadStatus } from './types';

const str = (value: unknown) => (typeof value === 'string' ? value : '');

function statusLabel(value: unknown): string {
  const key = str(value);
  return key in STATUS_LABEL ? STATUS_LABEL[key as LeadStatus] : key;
}

/** Why an assignment happened (PRD DIST-7), as a short suffix. */
function why(p: Record<string, unknown>): string {
  const parts: string[] = [];
  if (p.reason === 'import') parts.push('import');
  if (p.reason === 'user_deactivated') parts.push('agent deactivated');
  if (p.method === 'round_robin') parts.push('round-robin');
  return parts.length > 0 ? ` (${parts.join(', ')})` : '';
}

/** One line describing the activity. Plain text only (notes are rendered as text, WORK-7). */
export function describeActivity(a: Activity, currency = 'INR'): string {
  const who = a.actor?.name ?? 'Scoop';
  const p = a.payload;
  switch (a.type) {
    case 'created':
      return `${who} created the lead${str(p.source) ? ` (source: ${str(p.source)})` : ''}`;
    case 'imported':
      return `${who} imported the lead`;
    case 'assigned':
      return `${who} assigned it to ${a.toUser?.name ?? 'an agent'}${why(p)}`;
    case 'reassigned':
      return `${who} moved it from ${a.fromUser?.name ?? 'an agent'} to ${a.toUser?.name ?? 'an agent'}${why(p)}`;
    case 'unassigned':
      return `${who} returned it to the pool${p.reason === 'user_deactivated' ? ` (${a.fromUser?.name ?? 'agent'} deactivated)` : ''}`;
    case 'status_changed': {
      const base = p.automatic
        ? `Status moved ${statusLabel(p.from)} → ${statusLabel(p.to)} after the first contact`
        : p.reopened
          ? `${who} reopened the lead (${statusLabel(p.from)} → ${statusLabel(p.to)})`
          : `${who} changed status ${statusLabel(p.from)} → ${statusLabel(p.to)}`;
      if (p.to === 'lost' && str(p.lostReason)) return `${base}: ${str(p.lostReason)}`;
      if (p.to === 'won' && typeof p.wonValue === 'number') {
        return `${base}: ${formatMoney(p.wonValue, currency)}`;
      }
      return base;
    }
    case 'call':
      return `${who} called: ${outcomeLabel(p.outcome)}`;
    case 'whatsapp':
      return `${who} sent a WhatsApp: ${outcomeLabel(p.outcome)}`;
    case 'note':
      return `${who} added a note`;
    case 'follow_up_set': {
      const when = str(p.dueAt) ? ` for ${formatDateTime(str(p.dueAt))}` : '';
      return `${who} ${p.rescheduled ? 'rescheduled the follow-up' : 'scheduled a follow-up'}${when}`;
    }
    case 'follow_up_done':
      return p.outcome === 'cancelled'
        ? `${who} cancelled the follow-up`
        : `${who} completed the follow-up`;
    case 'flagged':
      return p.doNotCall ? `${who} marked the lead Do not call` : `${who} cleared Do not call`;
    case 'edited': {
      const fields = Array.isArray(p.fields) ? (p.fields as unknown[]).map(String).join(', ') : '';
      return `${who} edited ${fields || 'the lead'}`;
    }
    case 'deleted':
      return `${who} deleted the lead`;
  }
}

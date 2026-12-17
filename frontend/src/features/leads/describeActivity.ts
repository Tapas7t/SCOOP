import { formatMoney } from '../../lib/format';
import { outcomeLabel, STATUS_LABEL } from './rules';
import type { Activity, LeadStatus } from './types';

const str = (value: unknown) => (typeof value === 'string' ? value : '');

function statusLabel(value: unknown): string {
  const key = str(value);
  return key in STATUS_LABEL ? STATUS_LABEL[key as LeadStatus] : key;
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
      return `${who} assigned it to ${a.toUser?.name ?? 'an agent'}`;
    case 'reassigned':
      return `${who} moved it from ${a.fromUser?.name ?? 'an agent'} to ${a.toUser?.name ?? 'an agent'}${p.reason === 'user_deactivated' ? ' (agent deactivated)' : ''}`;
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
    case 'follow_up_set':
      return `${who} scheduled a follow-up`;
    case 'follow_up_done':
      return `${who} completed a follow-up`;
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

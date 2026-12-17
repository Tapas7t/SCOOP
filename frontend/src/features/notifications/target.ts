import type { AppNotification } from './api';

/** Where a notification leads: its lead, its import, or the leads waiting for an agent. */
export function notificationHref(n: AppNotification, role: 'admin' | 'agent'): string | null {
  const base = role === 'admin' ? '/admin' : '/agent';
  if (n.leadId) return `${base}/leads/${n.leadId}`;
  if (n.importId && role === 'admin') return `/admin/imports?id=${n.importId}`;
  if (n.type === 'no_eligible_agent' && role === 'admin') {
    return '/admin/leads?flags=needsAssignment';
  }
  return null;
}

export const TYPE_LABEL: Record<AppNotification['type'], string> = {
  follow_up_due: 'Follow-up',
  no_eligible_agent: 'Needs an agent',
  import_finished: 'Import',
  lead_overdue: 'Overdue',
  lead_stale: 'Stale',
  lead_assigned: 'New lead',
};

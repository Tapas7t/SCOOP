// One source for status colours (badges, bars, filters). Values live in index.css.
import type { LeadStatus } from '../features/leads/types';

export const STATUS_ORDER: LeadStatus[] = ['new', 'contacted', 'qualified', 'won', 'lost'];

export const STATUS_LABEL: Record<LeadStatus, string> = {
  new: 'New',
  contacted: 'Contacted',
  qualified: 'Qualified',
  won: 'Won',
  lost: 'Lost',
};

/** Tailwind classes per status: soft badge, solid dot / bar. */
export const STATUS_CLASS: Record<LeadStatus, { badge: string; solid: string }> = {
  new: { badge: 'bg-status-new-soft text-status-new-text', solid: 'bg-status-new' },
  contacted: {
    badge: 'bg-status-contacted-soft text-status-contacted-text',
    solid: 'bg-status-contacted',
  },
  qualified: {
    badge: 'bg-status-qualified-soft text-status-qualified-text',
    solid: 'bg-status-qualified',
  },
  won: { badge: 'bg-status-won-soft text-status-won-text', solid: 'bg-status-won' },
  lost: { badge: 'bg-status-lost-soft text-status-lost-text', solid: 'bg-status-lost' },
};

import type { FollowUp } from './api';

export const followUpLead = {
  id: 'lead1',
  name: 'Aarav Sharma',
  phoneE164: '+919876543210',
  status: 'contacted',
  doNotCall: false,
};

export function makeFollowUp(overrides: Partial<FollowUp> = {}): FollowUp {
  return {
    id: 'f1',
    leadId: 'lead1',
    lead: followUpLead,
    agent: { id: 'a1', name: 'Rahul Agent' },
    dueAt: '2026-12-01T10:00:00.000Z',
    note: 'Ask about the site visit',
    status: 'pending',
    overdue: false,
    completedAt: null,
    createdAt: '2026-11-30T10:00:00.000Z',
    ...overrides,
  };
}

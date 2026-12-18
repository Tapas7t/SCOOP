import type { Lead } from './types';

export function makeLead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: 'lead1',
    name: 'Aarav Sharma',
    phoneE164: '+919876543210',
    email: 'aarav@example.com',
    city: 'Pune',
    source: 'Website',
    extra: {},
    status: 'new',
    lostReason: null,
    wonValue: null,
    assignedTo: 'u1',
    assignee: { id: 'u1', name: 'Rahul Agent' },
    assignedAt: '2026-12-01T10:00:00.000Z',
    firstContactAt: null,
    lastActivityAt: null,
    nextFollowUpAt: null,
    closedAt: null,
    flags: { overdue: false, stale: false, needsAssignment: false },
    doNotCall: false,
    lastNote: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

export const emptyTimeline = {
  status: 200,
  data: { success: true, data: [], pagination: { limit: 20, nextCursor: null } },
};

export function paginated<T>(data: T[], page = 1, totalPages = 1) {
  return {
    status: 200,
    data: { success: true, data, pagination: { total: data.length, page, limit: 20, totalPages } },
  };
}

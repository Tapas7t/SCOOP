// The admin Leads page keeps every filter in the URL, so dashboard numbers can link straight
// to the matching list and any view can be shared:
//   /admin/leads?status=won&agent=<id>&from=2026-12-01&to=2026-12-17&dateField=closedAt
import { isDateKey } from '../../lib/dateRange';
import type { LeadQuery, LeadSort } from './types';

export const FILTER_KEYS = [
  'status',
  'agent',
  'contactOwner',
  'closedOwner',
  'source',
  'lostReason',
  'from',
  'to',
  'dateField',
  'search',
  'reached',
  'flags',
  'recentNote',
] as const;

const SORTS: LeadSort[] = [
  'newest',
  'oldest',
  'followUp',
  'followUpLatest',
  'recentActivity',
  'leastRecentActivity',
  'name',
  'nameDesc',
  'latestNote',
];

export interface LeadFilters {
  status: string | null;
  agent: string | null;
  /** Whose lead it was at the first contact (report drill-downs). */
  contactOwner: string | null;
  /** Whose lead it was when it closed (report drill-downs). */
  closedOwner: string | null;
  source: string | null;
  lostReason: string | null;
  from: string | null;
  to: string | null;
  dateField: 'createdAt' | 'closedAt';
  search: string | null;
  reached: 'contacted' | 'qualified' | null;
  flags: string | null;
  recentNote: boolean;
  sort: LeadSort;
  page: number;
}

export function readFilters(params: URLSearchParams): LeadFilters {
  /** The value, with an empty string read as "not set". */
  const get = (key: string): string | null => {
    const value = params.get(key);
    return value === null || value === '' ? null : value;
  };
  const from = params.get('from');
  const to = params.get('to');
  const reached = params.get('reached');
  const sort = params.get('sort') as LeadSort | null;
  return {
    status: get('status'),
    agent: get('agent'),
    contactOwner: get('contactOwner'),
    closedOwner: get('closedOwner'),
    source: get('source'),
    lostReason: get('lostReason'),
    from: isDateKey(from) ? from : null,
    to: isDateKey(to) ? to : null,
    dateField: params.get('dateField') === 'closedAt' ? 'closedAt' : 'createdAt',
    search: get('search'),
    reached: reached === 'contacted' || reached === 'qualified' ? reached : null,
    flags: get('flags'),
    recentNote: params.get('recentNote') === 'true',
    sort: sort && SORTS.includes(sort) ? sort : 'newest',
    page: Math.max(1, Number(params.get('page')) || 1),
  };
}

/** URL filters → GET /leads query. */
export function toLeadQuery(f: LeadFilters, limit = 25): LeadQuery {
  const q: LeadQuery = { page: f.page, limit, sort: f.sort };
  if (f.status) q.status = f.status;
  if (f.agent) q.assignedTo = f.agent;
  if (f.contactOwner) q.firstContactOwner = f.contactOwner;
  if (f.closedOwner) q.closedOwner = f.closedOwner;
  if (f.source) q.source = f.source;
  if (f.lostReason) q.lostReason = f.lostReason;
  if (f.search) q.search = f.search;
  if (f.flags) q.flags = f.flags;
  if (f.reached) q.reached = f.reached;
  if (f.recentNote) q.recentNote = 'true';
  if (f.from) q.from = f.from;
  if (f.to) q.to = f.to;
  if (f.from || f.to) q.dateField = f.dateField;
  return q;
}

/** The same URL with `lead` set (opens the drawer) — other filters kept. */
export function withLead(params: URLSearchParams, leadId: string | null): string {
  const next = new URLSearchParams(params);
  if (leadId) next.set('lead', leadId);
  else next.delete('lead');
  const s = next.toString();
  return s ? `?${s}` : '';
}

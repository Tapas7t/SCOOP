export type DemoLeadStatus = 'new' | 'contacted' | 'qualified' | 'won' | 'lost';

export interface DemoLead {
  id: string;
  name: string;
  phone: string;
  city: string;
  source: string;
  status: DemoLeadStatus;
  assignee: string | null;
  overdue: boolean;
  stale: boolean;
  lastActivity: string;
  nextFollowUp: string | null;
  notes: string;
}

export interface DemoActivity {
  id: string;
  type: 'imported' | 'assigned' | 'call' | 'whatsapp' | 'follow_up_set' | 'status_changed';
  summary: string;
  actor: string;
  when: string;
}

export interface WorkflowStep {
  id: string;
  number: string;
  title: string;
  description: string;
  cardType: 'import' | 'distribute' | 'followup' | 'sla';
}

export const STATUS_META: Record<
  DemoLeadStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  new: {
    label: 'New',
    badgeClass: 'bg-status-new-soft text-status-new-text border-status-new/20',
    dotClass: 'bg-status-new',
  },
  contacted: {
    label: 'Contacted',
    badgeClass: 'bg-status-contacted-soft text-status-contacted-text border-status-contacted/20',
    dotClass: 'bg-status-contacted',
  },
  qualified: {
    label: 'Qualified',
    badgeClass: 'bg-status-qualified-soft text-status-qualified-text border-status-qualified/20',
    dotClass: 'bg-status-qualified',
  },
  won: {
    label: 'Won',
    badgeClass: 'bg-status-won-soft text-status-won-text border-status-won/20',
    dotClass: 'bg-status-won',
  },
  lost: {
    label: 'Lost',
    badgeClass: 'bg-status-lost-soft text-status-lost-text border-status-lost/20',
    dotClass: 'bg-status-lost',
  },
};

export const WORKFLOW_STEPS: WorkflowStep[] = [
  {
    id: 'import',
    number: '01',
    title: 'Import CSVs without messy duplicates',
    description:
      'Upload up to 50,000 rows, map phone or email columns, and choose whether duplicate leads are skipped or updated in place.',
    cardType: 'import',
  },
  {
    id: 'distribute',
    number: '02',
    title: 'Distribute round-robin or assign manually',
    description:
      'Route new leads automatically across active agents under their open-lead cap, or assign batches manually from the Leads table.',
    cardType: 'distribute',
  },
  {
    id: 'followup',
    number: '03',
    title: 'Call or WhatsApp, then log in one tap',
    description:
      'Agents launch Call or WhatsApp directly from their mobile-ready workspace and record the outcome and next follow-up immediately.',
    cardType: 'followup',
  },
  {
    id: 'sla',
    number: '04',
    title: 'Catch overdue leads before they go cold',
    description:
      'Scoop checks response-time rules every 5 minutes, flags Overdue or Stale leads, and can auto-reassign uncontacted leads.',
    cardType: 'sla',
  },
];

export const DEMO_AGENTS = [
  {
    id: 'ananya',
    name: 'Ananya Rao',
    openLeads: 14,
    cap: 25,
    contacted: 38,
    won: 11,
    firstContact: '18m',
  },
  {
    id: 'rohan',
    name: 'Rohan Mehta',
    openLeads: 19,
    cap: 25,
    contacted: 34,
    won: 9,
    firstContact: '24m',
  },
  {
    id: 'priya',
    name: 'Priya Nair',
    openLeads: 11,
    cap: 20,
    contacted: 29,
    won: 8,
    firstContact: '15m',
  },
];

export const INITIAL_DEMO_LEADS: DemoLead[] = [
  {
    id: 'L-101',
    name: 'Vikramaditya Joshi',
    phone: '+91 98201 44210',
    city: 'Pune',
    source: 'Website Form',
    status: 'new',
    assignee: 'Ananya Rao',
    overdue: true,
    stale: false,
    lastActivity: 'Assigned 3h ago',
    nextFollowUp: 'Due today, 4:30 PM',
    notes: 'Requested callback on 2BHK inventory.',
  },
  {
    id: 'L-102',
    name: 'Meera Deshmukh',
    phone: '+91 97654 11890',
    city: 'Bengaluru',
    source: 'Meta Ads',
    status: 'contacted',
    assignee: 'Rohan Mehta',
    overdue: false,
    stale: false,
    lastActivity: 'WhatsApp sent 25m ago',
    nextFollowUp: 'Tomorrow, 11:00 AM',
    notes: 'Shared brochure PDF; asked for pricing sheet.',
  },
  {
    id: 'L-103',
    name: 'Kabir Malhotra',
    phone: '+91 98111 73004',
    city: 'Gurugram',
    source: 'CSV Import',
    status: 'qualified',
    assignee: 'Priya Nair',
    overdue: false,
    stale: false,
    lastActivity: 'Call logged 2h ago',
    nextFollowUp: 'Thu, 3:00 PM',
    notes: 'Site visit confirmed for Saturday morning.',
  },
  {
    id: 'L-104',
    name: 'Sneha Kulkarni',
    phone: '+91 99230 56412',
    city: 'Mumbai',
    source: 'Referral',
    status: 'new',
    assignee: null,
    overdue: false,
    stale: false,
    lastActivity: 'Imported 10m ago',
    nextFollowUp: null,
    notes: 'Awaiting round-robin or manual assignment.',
  },
  {
    id: 'L-105',
    name: 'Arjun Verma',
    phone: '+91 98450 22981',
    city: 'Hyderabad',
    source: 'Website Form',
    status: 'won',
    assignee: 'Ananya Rao',
    overdue: false,
    stale: false,
    lastActivity: 'Marked Won yesterday',
    nextFollowUp: null,
    notes: 'Closed after second follow-up call.',
  },
  {
    id: 'L-106',
    name: 'Divya Menon',
    phone: '+91 98951 60345',
    city: 'Kochi',
    source: 'Meta Ads',
    status: 'contacted',
    assignee: 'Rohan Mehta',
    overdue: false,
    stale: true,
    lastActivity: 'No activity for 6d',
    nextFollowUp: null,
    notes: 'Asked to call back next week; needs nudge.',
  },
];

export const INITIAL_DEMO_TIMELINE: DemoActivity[] = [
  {
    id: 'act-1',
    type: 'whatsapp',
    summary: 'WhatsApp logged · Interested — "Shared brochure and slot options"',
    actor: 'Ananya Rao',
    when: '12m ago',
  },
  {
    id: 'act-2',
    type: 'follow_up_set',
    summary: 'Follow-up scheduled for Tomorrow, 11:00 AM',
    actor: 'Ananya Rao',
    when: '12m ago',
  },
  {
    id: 'act-3',
    type: 'call',
    summary: 'Call logged · Call back later',
    actor: 'Ananya Rao',
    when: '2h ago',
  },
  {
    id: 'act-4',
    type: 'assigned',
    summary: 'Auto-assigned via round-robin to Ananya Rao',
    actor: 'Scoop',
    when: '3h ago',
  },
  {
    id: 'act-5',
    type: 'imported',
    summary: 'Imported from oct-webinar-leads.csv',
    actor: 'Admin',
    when: '3h ago',
  },
];

export const ANALYTICS_SERIES: Record<
  '7d' | '30d' | '90d',
  {
    label: string;
    total: string;
    contacted: string;
    won: string;
    medianFirstContact: string;
    points: number[];
    pipeline: { status: DemoLeadStatus; count: number; pct: number }[];
  }
> = {
  '7d': {
    label: 'Last 7 days',
    total: '312',
    contacted: '248',
    won: '34',
    medianFirstContact: '19m',
    points: [28, 42, 39, 54, 48, 63, 71],
    pipeline: [
      { status: 'new', count: 64, pct: 21 },
      { status: 'contacted', count: 118, pct: 38 },
      { status: 'qualified', count: 68, pct: 22 },
      { status: 'won', count: 34, pct: 11 },
      { status: 'lost', count: 28, pct: 8 },
    ],
  },
  '30d': {
    label: 'Last 30 days',
    total: '1,284',
    contacted: '1,042',
    won: '149',
    medianFirstContact: '22m',
    points: [36, 44, 52, 49, 61, 58, 76],
    pipeline: [
      { status: 'new', count: 242, pct: 19 },
      { status: 'contacted', count: 498, pct: 39 },
      { status: 'qualified', count: 291, pct: 23 },
      { status: 'won', count: 149, pct: 12 },
      { status: 'lost', count: 104, pct: 7 },
    ],
  },
  '90d': {
    label: 'Last 90 days',
    total: '3,910',
    contacted: '3,190',
    won: '462',
    medianFirstContact: '21m',
    points: [30, 38, 47, 56, 62, 69, 82],
    pipeline: [
      { status: 'new', count: 720, pct: 18 },
      { status: 'contacted', count: 1510, pct: 39 },
      { status: 'qualified', count: 890, pct: 23 },
      { status: 'won', count: 462, pct: 12 },
      { status: 'lost', count: 328, pct: 8 },
    ],
  },
};

export const CAPABILITIES = [
  {
    title: 'Lead management',
    summary:
      'Filter by status, source, assignee, date range, or Overdue and Stale flags. Inspect full details and notes in a slide-over drawer.',
    tag: 'Pipeline',
  },
  {
    title: 'CSV lead import',
    summary:
      'Upload CSV files up to 50,000 rows, map phone, email, city, and custom fields, and choose to skip or update duplicate records.',
    tag: 'Ingestion',
  },
  {
    title: 'Manual & auto distribution',
    summary:
      'Share imports round-robin across available agents under their open-lead cap, or assign and reassign leads manually in bulk.',
    tag: 'Routing',
  },
  {
    title: 'Sales agent workspace',
    summary:
      'A focused mobile-ready queue split into New, Follow-ups due, All open, and Closed—so agents always know who to contact next.',
    tag: 'Execution',
  },
  {
    title: 'Call & WhatsApp follow-ups',
    summary:
      'Launch a phone call or WhatsApp chat in one tap, log structured outcomes, and schedule follow-up reminders with overdue alerts.',
    tag: 'Outreach',
  },
  {
    title: 'Activity tracking',
    summary:
      'Every import, assignment, call, WhatsApp log, note, and status change is recorded in an immutable chronological lead timeline.',
    tag: 'Audit trail',
  },
  {
    title: 'Admin analytics & SLA rules',
    summary:
      'Track conversion rates, median first-contact time, and pipeline stages, backed by 5-minute SLA checks and automatic reassignment.',
    tag: 'Visibility',
  },
];

export interface ProblemState {
  id: 'before' | 'after';
  label: string;
  headline: string;
  summary: string;
  rows: {
    lead: string;
    detail: string;
    status: string;
    tone: 'bad' | 'good';
  }[];
}

export const PROBLEM_STATES: Record<'before' | 'after', ProblemState> = {
  before: {
    id: 'before',
    label: 'Without Scoop',
    headline: 'Leads arrive in CSVs and chats—then go cold without ownership.',
    summary:
      'When spreadsheets are shared manually, duplicate phone numbers slip through, callbacks are forgotten, and admins have no way to see who was contacted.',
    rows: [
      {
        lead: 'Vikramaditya Joshi',
        detail: 'CSV row #142 · No owner assigned · Uploaded 4h ago',
        status: 'Unclaimed',
        tone: 'bad',
      },
      {
        lead: 'Meera Deshmukh',
        detail: 'Called yesterday · Notes buried in personal WhatsApp',
        status: 'No log',
        tone: 'bad',
      },
      {
        lead: 'Kabir Malhotra',
        detail: 'Imported twice from two ad sheets · Conflicting status',
        status: 'Duplicate',
        tone: 'bad',
      },
      {
        lead: 'Divya Menon',
        detail: 'Promised callback 5 days ago · No reminder triggered',
        status: 'Forgotten',
        tone: 'bad',
      },
    ],
  },
  after: {
    id: 'after',
    label: 'With Scoop',
    headline: 'Every lead is deduplicated, assigned, and tracked to a clear outcome.',
    summary:
      'Scoop validates phone and email on import, routes leads round-robin under agent caps, and flags overdue or stale leads every 5 minutes.',
    rows: [
      {
        lead: 'Vikramaditya Joshi',
        detail: 'Auto-assigned to Ananya Rao · 2h first-contact SLA active',
        status: 'New · Assigned',
        tone: 'good',
      },
      {
        lead: 'Meera Deshmukh',
        detail: 'WhatsApp logged · Follow-up scheduled for Tomorrow, 11:00 AM',
        status: 'Contacted',
        tone: 'good',
      },
      {
        lead: 'Kabir Malhotra',
        detail: 'Duplicate phone skipped on import · Existing timeline preserved',
        status: 'Deduplicated',
        tone: 'good',
      },
      {
        lead: 'Divya Menon',
        detail: 'Flagged Stale after 5 days idle · Surfaced to admin & agent',
        status: 'SLA Flagged',
        tone: 'good',
      },
    ],
  },
};

export interface RoleExperience {
  id: 'platform' | 'admin' | 'agent';
  index: string;
  role: string;
  routeHint: string;
  headline: string;
  summary: string;
  capabilities: string[];
}

export const ROLE_EXPERIENCES: RoleExperience[] = [
  {
    id: 'platform',
    index: '01',
    role: 'Platform Owner',
    routeHint: '/platform',
    headline: 'Multi-tenant provisioning & signup control',
    summary:
      'Manage the businesses running on Scoop from a dedicated platform console separated from tenant data.',
    capabilities: [
      'Review, approve, or reject pending business signups',
      'Create tenant workspaces directly with owner credentials',
      'Control self-serve signup mode across the platform',
    ],
  },
  {
    id: 'admin',
    index: '02',
    role: 'Business Admin',
    routeHint: '/admin',
    headline: 'Lead routing, SLA rules & team analytics',
    summary:
      'Oversee every lead in your business, balance workload across reps, and spot bottlenecks early.',
    capabilities: [
      'Upload CSVs up to 50,000 rows with skip or update duplicate policies',
      'Distribute round-robin under agent open-lead caps or assign manually',
      'Set first-contact, stale, and working-hour auto-reassignment rules',
      'Monitor pipeline stages, conversion %, and median first-contact time',
    ],
  },
  {
    id: 'agent',
    index: '03',
    role: 'Sales Agent',
    routeHint: '/agent',
    headline: 'Focused mobile queue & one-tap follow-ups',
    summary:
      'Work through assigned leads without clutter—always knowing who to call or message next.',
    capabilities: [
      'Queues split into New, Follow-ups due, All open, and Closed',
      'One-tap Call and WhatsApp actions with instant outcome logging',
      'Schedule follow-up dates and add notes to the lead timeline',
    ],
  },
];

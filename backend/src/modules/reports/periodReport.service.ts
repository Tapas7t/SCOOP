// Monthly / yearly reports (Phase 3 contract): GET /reports/periods, /reports/period-detail and
// /reports/export.csv all read the result of this one service, so the screen and the CSV can't
// disagree. Every metric family is one aggregate grouped by a key: the period, the agent
// (by that metric's own attribution, see populations.ts), the source, or the whole range.
//
// Clocks:
//   - Cohort (createdAt; imports count when they enter SCOOP): leads, contacted, qualified,
//     Won now, cohort conversion = Won now / created.
//   - Outcomes (closedAt): Won, Lost and Won value in the period, credited to the owner when it
//     closed. LIMITATION: closedAt is cleared when a lead is reopened, so a reopened lead leaves
//     the period it was closed in; there is no outcome history yet.
//   - First contact (firstContactAt): made (by the actor, firstContactBy) and owned (by the
//     owner at that moment, firstContactOwner), the owner's working-time response and the
//     first-contact SLA result, all recorded with the contact. LIMITATION: misses without any
//     contact, or before a reassignment, are not recorded; leads from before the recording
//     count as "not recorded", never estimated.
//   - Workload (assignment events in the history): distinct leads given to the agent.
// Period boundaries use the business's CURRENT time zone (echoed as `timezone`).
// Aggregates run in the request's tenant context: the tenantScope plugin puts the tenant
// $match first; no $lookup is used.
import { Types, type Aggregate } from 'mongoose';
import { AppError } from '../../utils/AppError.js';
import { addDays, dateKeyIn, startOfDayIn } from '../../utils/timezone.js';
import { Activity } from '../leads/activity.model.js';
import { Lead } from '../leads/lead.model.js';
import { LEAD_STATUSES, OPEN_STATUSES, type LeadStatus } from '../leads/lead.rules.js';
import { dealValueOf } from '../settings/rules.js';
import { Tenant } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import {
  ASSIGNMENT_EVENT_TYPES,
  ASSIGNMENT_RECIPIENT,
  CLOSED_OWNER,
  closedOwnerIs,
  CONTACTED_EXPR,
  FIRST_CONTACT_OWNER,
  firstContactOwnerIs,
  legacyQualifiedLeadIds,
  qualifiedExpr,
} from './populations.js';

export type Granularity = 'day' | 'month' | 'year';
/** Day buckets serve the monthly trend chart; months and years are the reporting periods. */
export const MAX_PERIODS: Record<Granularity, number> = { day: 62, month: 24, year: 5 };
const UNIT: Record<Granularity, string> = { day: 'days', month: 'months', year: 'years' };
const FORMAT_HINT: Record<Granularity, string> = {
  day: 'YYYY-MM-DD',
  month: 'YYYY-MM',
  year: 'YYYY',
};

export const BOUNDARY_NOTE =
  "Period boundaries use the business's current time zone. If the time zone was changed, " +
  'earlier periods are shown in the new zone.';

export interface Period {
  period: string;
  /** First day / last day, "YYYY-MM-DD" in the business time zone (drill-down range). */
  from: string;
  to: string;
  start: Date;
  /** Exclusive: the next period's start. */
  next: Date;
  partial: boolean;
}

export interface Metrics {
  cohort: {
    leadsCreated: number;
    contacted: number;
    qualified: number;
    wonNow: number;
    /** Leads created in the period that are Won now, in percent; null with none. */
    conversion: number | null;
  };
  /** By closedAt (see the limitation above). wonValue: minor units; null when amounts are off. */
  outcomes: { won: number; lost: number; wonValue: number | null };
  contactWork: { firstContactsMade: number; callsLogged: number; messagesLogged: number };
  firstContact: { owned: number; medianResponseMs: number | null; responseNotMeasured: number };
  /** First-contact SLA as recorded at the contact; rate = met / (met + missed). */
  firstContactSla: {
    met: number;
    missed: number;
    rate: number | null;
    notApplicable: number;
    notRecorded: number;
  };
  /** Distinct (lead, agent) assignments received. */
  assignments: { received: number };
}

/** A Leads-list query (GET /leads parameters) that returns the leads behind a number. */
export type DrillQuery = Record<string, string>;
export type Drill = Partial<Record<string, DrillQuery>>;

export interface PeriodRow extends Metrics {
  period: string;
  partial: boolean;
  start: string;
  end: string;
  drill: Drill;
}

interface Envelope {
  timezone: string;
  asOf: string;
  boundaryNote: string;
  currency: { code: string; minorUnits: number };
  dealValue: { enabled: boolean; label: string };
}

export interface PeriodsReport extends Envelope {
  granularity: Granularity;
  from: string;
  to: string;
  filters: { agentId: string | null };
  periods: PeriodRow[];
  totals: Metrics & { drill: Drill };
}

export interface AgentDetailRow extends Metrics {
  agentId: string | null;
  name: string;
  status: 'active' | 'invited' | 'deactivated' | null;
  openNow: number;
  overdueNow: number;
  drill: Drill;
}

export interface ContributorRow {
  userId: string;
  name: string;
  role: string;
  firstContactsMade: number;
  callsLogged: number;
  messagesLogged: number;
  drill: Drill;
}

export interface SourceRow {
  /** Grouping key: lower-cased, trimmed; null = no source. */
  source: string | null;
  label: string;
  leadsCreated: number;
  wonNow: number;
  conversion: number | null;
  won: number;
  lost: number;
  wonValue: number | null;
  firstContactsOwned: number;
  slaMet: number;
  slaMissed: number;
  slaRate: number | null;
}

export interface PeriodDetail extends Envelope {
  period: string;
  granularity: Granularity;
  partial: boolean;
  start: string;
  end: string;
  filters: { agentId: string | null };
  totals: Metrics & { drill: Drill };
  funnel: { stage: 'new' | 'contacted' | 'qualified' | 'won'; count: number }[];
  byStatus: Record<LeadStatus, number>;
  agents: AgentDetailRow[];
  contributors: ContributorRow[];
  sources: SourceRow[];
  lostReasons: { reason: string | null; count: number }[];
  now: { asOf: string; overdue: number; stale: number; needsAssignment: number };
}

// ── Helpers ─────────────────────────────────────────────────────────────────

export const percent = (part: number, whole: number) =>
  whole === 0 ? null : Math.round((part / whole) * 1000) / 10;

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : Math.round(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
}

/** Minor units of a currency (INR 2, JPY 0, KWD 3). */
export function minorUnitsOf(currency: string): number {
  try {
    return (
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

const PERIOD_FORMAT: Record<Granularity, RegExp> = {
  day: /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/,
  month: /^\d{4}-(0[1-9]|1[0-2])$/,
  year: /^\d{4}$/,
};

/** A real calendar day ("2026-02-30" is not). */
const isRealDay = (key: string) => new Date(`${key}T00:00:00Z`).toISOString().slice(0, 10) === key;

export function granularityOf(period: string): Granularity | null {
  if (PERIOD_FORMAT.day.test(period)) return isRealDay(period) ? 'day' : null;
  if (PERIOD_FORMAT.month.test(period)) return 'month';
  if (PERIOD_FORMAT.year.test(period)) return 'year';
  return null;
}

function firstDay(period: string, granularity: Granularity): string {
  if (granularity === 'day') return period;
  return granularity === 'month' ? `${period}-01` : `${period}-01-01`;
}

function nextPeriod(period: string, granularity: Granularity): string {
  if (granularity === 'day') return addDays(period, 1);
  if (granularity === 'year') return String(Number(period) + 1);
  const [y, m] = period.split('-').map(Number);
  const month = (m ?? 1) + 1;
  return month > 12
    ? `${String((y ?? 0) + 1)}-01`
    : `${String(y)}-${String(month).padStart(2, '0')}`;
}

/** The periods from..to (inclusive), with their instants in `timezone`. */
export function periodsBetween(
  granularity: Granularity,
  from: string,
  to: string,
  timezone: string,
  now: Date,
): Period[] {
  const bad = (message: string) =>
    new AppError(400, 'VALIDATION_ERROR', 'Validation failed', { from: [message] });
  if (granularityOf(from) !== granularity || granularityOf(to) !== granularity) {
    throw bad(`Use the format ${FORMAT_HINT[granularity]}`);
  }
  if (from > to) throw bad('"from" must be on or before "to"');
  const periods: Period[] = [];
  for (let p = from; p <= to; p = nextPeriod(p, granularity)) {
    if (periods.length === MAX_PERIODS[granularity]) {
      throw bad(`Pick at most ${String(MAX_PERIODS[granularity])} ${UNIT[granularity]}`);
    }
    const fromKey = firstDay(p, granularity);
    const nextKey = firstDay(nextPeriod(p, granularity), granularity);
    const start = startOfDayIn(timezone, fromKey);
    const next = startOfDayIn(timezone, nextKey);
    if (start > now) throw bad('Periods in the future have no data yet');
    periods.push({
      period: p,
      from: fromKey,
      to: addDays(nextKey, -1),
      start,
      next,
      partial: now < next,
    });
  }
  return periods;
}

/** The current period's key in the business time zone. */
export function currentPeriod(granularity: Granularity, timezone: string, now: Date): string {
  const today = dateKeyIn(timezone, now);
  if (granularity === 'day') return today;
  return granularity === 'month' ? today.slice(0, 7) : today.slice(0, 4);
}

/** A short label for a period key: "20 Dec", "Dec 2026", "2026". */
export function periodLabel(period: string, granularity: Granularity): string {
  if (granularity === 'year') return period;
  const [y, m, d] = period.split('-').map(Number);
  const date = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
  const options: Intl.DateTimeFormatOptions =
    granularity === 'day'
      ? { day: 'numeric', month: 'short', timeZone: 'UTC' }
      : { month: 'short', year: 'numeric', timeZone: 'UTC' };
  return new Intl.DateTimeFormat('en-IN', options).format(date);
}

export interface TrendBucket {
  key: string;
  label: string;
  partial: boolean;
  /** Leads created in the bucket. */
  leads: number;
  /** Of those, contacted (now). */
  contacted: number;
  /** Closed Won / Lost in the bucket (closedAt). */
  won: number;
  lost: number;
  /** Minor units; only when deal amounts are on. */
  wonValue?: number;
}

export interface TrendsReport extends Envelope {
  granularity: 'day' | 'month';
  from: string;
  to: string;
  filters: { agentId: string | null };
  buckets: TrendBucket[];
}

// ── Grouping keys ───────────────────────────────────────────────────────────

const NONE = 'none';
/** An expression's value as a string key; null / missing → "none". */
const keyOf = (expr: unknown) => ({ $ifNull: [{ $toString: expr }, NONE] });

/** The period a date falls in (the match already keeps it inside the range). */
function periodKey(path: string, periods: Period[]) {
  return {
    $switch: {
      branches: periods.map((p) => ({ case: { $lt: [path, p.next] }, then: p.period })),
      default: NONE,
    },
  };
}

const SOURCE_KEY = {
  $let: {
    vars: { s: { $toLower: { $trim: { input: { $ifNull: ['$source', ''] } } } } },
    in: { $cond: [{ $eq: ['$$s', ''] }, NONE, '$$s'] },
  },
};

/** How a family is grouped: by period, by its own agent attribution, by source, or not. */
type Grouping =
  { by: 'period'; periods: Period[] } | { by: 'agent' } | { by: 'source' } | { by: 'total' };

const inRange = (start: Date, next: Date) => ({ $gte: start, $lt: next });

// ── Metric families ─────────────────────────────────────────────────────────

interface Scope {
  start: Date;
  next: Date;
  /** Narrow every family to this agent, each by its own attribution. */
  agentId: Types.ObjectId | null;
}

type Groups<T> = Map<string, T>;

async function grouped<T extends { _id: string }>(rows: Aggregate<T[]>): Promise<Groups<T>> {
  const list = await rows.allowDiskUse(true);
  return new Map(list.map((r) => [r._id, r]));
}

interface CohortGroup {
  _id: string;
  leadsCreated: number;
  contacted: number;
  qualified: number;
  wonNow: number;
}

async function cohortFamily(scope: Scope, grouping: Grouping, legacyQualified: Types.ObjectId[]) {
  const key =
    grouping.by === 'period'
      ? periodKey('$createdAt', grouping.periods)
      : grouping.by === 'agent'
        ? keyOf('$assignedTo')
        : grouping.by === 'source'
          ? SOURCE_KEY
          : 'all';
  return grouped(
    Lead.aggregate<CohortGroup>([
      {
        $match: {
          isDeleted: false,
          createdAt: inRange(scope.start, scope.next),
          ...(scope.agentId ? { assignedTo: scope.agentId } : {}),
        },
      },
      {
        $group: {
          _id: key,
          leadsCreated: { $sum: 1 },
          contacted: { $sum: { $cond: [CONTACTED_EXPR, 1, 0] } },
          qualified: { $sum: { $cond: [qualifiedExpr(legacyQualified), 1, 0] } },
          wonNow: { $sum: { $cond: [{ $eq: ['$status', 'won'] }, 1, 0] } },
        },
      },
    ]),
  );
}

interface OutcomeGroup {
  _id: string;
  won: number;
  lost: number;
  wonValue: number;
}

async function outcomeFamily(scope: Scope, grouping: Grouping) {
  const key =
    grouping.by === 'period'
      ? periodKey('$closedAt', grouping.periods)
      : grouping.by === 'agent'
        ? keyOf(CLOSED_OWNER)
        : grouping.by === 'source'
          ? SOURCE_KEY
          : 'all';
  return grouped(
    Lead.aggregate<OutcomeGroup>([
      {
        $match: {
          isDeleted: false,
          status: { $in: ['won', 'lost'] },
          closedAt: inRange(scope.start, scope.next),
          ...(scope.agentId ? { $and: [closedOwnerIs(scope.agentId)] } : {}),
        },
      },
      {
        $group: {
          _id: key,
          won: { $sum: { $cond: [{ $eq: ['$status', 'won'] }, 1, 0] } },
          lost: { $sum: { $cond: [{ $eq: ['$status', 'lost'] }, 1, 0] } },
          wonValue: {
            $sum: { $cond: [{ $eq: ['$status', 'won'] }, { $ifNull: ['$wonValue', 0] }, 0] },
          },
        },
      },
    ]),
  );
}

interface ResponsibilityGroup {
  _id: string;
  owned: number;
  responses: (number | null)[];
  slaMet: number;
  slaMissed: number;
  slaNotApplicable: number;
  slaNotRecorded: number;
}

/** First contacts by the owner responsible at the time, with what was recorded then. */
async function responsibilityFamily(scope: Scope, grouping: Grouping) {
  const key =
    grouping.by === 'period'
      ? periodKey('$firstContactAt', grouping.periods)
      : grouping.by === 'agent'
        ? keyOf(FIRST_CONTACT_OWNER)
        : grouping.by === 'source'
          ? SOURCE_KEY
          : 'all';
  return grouped(
    Lead.aggregate<ResponsibilityGroup>([
      {
        $match: {
          isDeleted: false,
          firstContactAt: inRange(scope.start, scope.next),
          ...(scope.agentId ? { $and: [firstContactOwnerIs(scope.agentId)] } : {}),
        },
      },
      {
        $group: {
          _id: key,
          owned: { $sum: 1 },
          // $push skips missing values; nulls are filtered later.
          responses: { $push: '$firstContactResponseMs' },
          slaMet: { $sum: { $cond: [{ $eq: ['$firstContactSlaMet', true] }, 1, 0] } },
          slaMissed: { $sum: { $cond: [{ $eq: ['$firstContactSlaMet', false] }, 1, 0] } },
          slaNotApplicable: {
            $sum: { $cond: [{ $eq: [{ $type: '$firstContactSlaMet' }, 'null'] }, 1, 0] },
          },
          slaNotRecorded: {
            $sum: { $cond: [{ $eq: [{ $type: '$firstContactSlaMet' }, 'missing'] }, 1, 0] },
          },
        },
      },
    ]),
  );
}

interface ActorGroup {
  _id: string;
  made: number;
}
interface ActivityWorkGroup {
  _id: string;
  calls: number;
  messages: number;
}

/** Contact work, credited to whoever did it (agents and admins). */
async function contactWorkFamily(scope: Scope, grouping: Grouping) {
  const leadKey =
    grouping.by === 'period'
      ? periodKey('$firstContactAt', grouping.periods)
      : grouping.by === 'agent'
        ? keyOf('$firstContactBy')
        : 'all';
  const activityKey =
    grouping.by === 'period'
      ? periodKey('$createdAt', grouping.periods)
      : grouping.by === 'agent'
        ? keyOf('$actorId')
        : 'all';
  const [made, work] = await Promise.all([
    grouped(
      Lead.aggregate<ActorGroup>([
        {
          $match: {
            isDeleted: false,
            firstContactAt: inRange(scope.start, scope.next),
            ...(scope.agentId ? { firstContactBy: scope.agentId } : {}),
          },
        },
        { $group: { _id: leadKey, made: { $sum: 1 } } },
      ]),
    ),
    grouped(
      Activity.aggregate<ActivityWorkGroup>([
        {
          $match: {
            type: { $in: ['call', 'whatsapp'] },
            createdAt: inRange(scope.start, scope.next),
            ...(scope.agentId ? { actorId: scope.agentId } : {}),
          },
        },
        {
          $group: {
            _id: activityKey,
            calls: { $sum: { $cond: [{ $eq: ['$type', 'call'] }, 1, 0] } },
            messages: { $sum: { $cond: [{ $eq: ['$type', 'whatsapp'] }, 1, 0] } },
          },
        },
      ]),
    ),
  ]);
  return { made, work };
}

interface AssignmentGroup {
  _id: string;
  received: number;
}

/** Distinct (lead, agent) assignments received ("unassigned" never counts). */
async function assignmentFamily(scope: Scope, grouping: Grouping) {
  const key =
    grouping.by === 'period'
      ? periodKey('$createdAt', grouping.periods)
      : grouping.by === 'agent'
        ? '$recipient'
        : 'all';
  return grouped(
    Activity.aggregate<AssignmentGroup>([
      {
        $match: {
          type: { $in: [...ASSIGNMENT_EVENT_TYPES] },
          createdAt: inRange(scope.start, scope.next),
        },
      },
      { $project: { leadId: 1, createdAt: 1, recipient: { $toString: ASSIGNMENT_RECIPIENT } } },
      {
        $match: {
          recipient: scope.agentId ? scope.agentId.toString() : { $nin: [null, ''] },
        },
      },
      { $group: { _id: { k: key, lead: '$leadId', agent: '$recipient' } } },
      { $group: { _id: '$_id.k', received: { $sum: 1 } } },
    ]),
  );
}

// ── Assembly ────────────────────────────────────────────────────────────────

interface Families {
  cohort: Groups<CohortGroup>;
  outcomes: Groups<OutcomeGroup>;
  responsibility: Groups<ResponsibilityGroup>;
  made: Groups<ActorGroup>;
  work: Groups<ActivityWorkGroup>;
  assignments: Groups<AssignmentGroup>;
}

async function families(
  scope: Scope,
  grouping: Grouping,
  legacyQualified: Types.ObjectId[],
): Promise<Families> {
  const [cohort, outcomes, responsibility, contactWork, assignments] = await Promise.all([
    cohortFamily(scope, grouping, legacyQualified),
    outcomeFamily(scope, grouping),
    responsibilityFamily(scope, grouping),
    contactWorkFamily(scope, grouping),
    assignmentFamily(scope, grouping),
  ]);
  return {
    cohort,
    outcomes,
    responsibility,
    made: contactWork.made,
    work: contactWork.work,
    assignments,
  };
}

function metricsFor(f: Families, k: string, amounts: boolean): Metrics {
  const c = f.cohort.get(k);
  const o = f.outcomes.get(k);
  const r = f.responsibility.get(k);
  const measured = (r?.responses ?? []).filter((v): v is number => typeof v === 'number');
  const met = r?.slaMet ?? 0;
  const missed = r?.slaMissed ?? 0;
  return {
    cohort: {
      leadsCreated: c?.leadsCreated ?? 0,
      contacted: c?.contacted ?? 0,
      qualified: c?.qualified ?? 0,
      wonNow: c?.wonNow ?? 0,
      conversion: percent(c?.wonNow ?? 0, c?.leadsCreated ?? 0),
    },
    outcomes: {
      won: o?.won ?? 0,
      lost: o?.lost ?? 0,
      wonValue: amounts ? (o?.wonValue ?? 0) : null,
    },
    contactWork: {
      firstContactsMade: f.made.get(k)?.made ?? 0,
      callsLogged: f.work.get(k)?.calls ?? 0,
      messagesLogged: f.work.get(k)?.messages ?? 0,
    },
    firstContact: {
      owned: r?.owned ?? 0,
      medianResponseMs: median(measured),
      responseNotMeasured: (r?.owned ?? 0) - measured.length,
    },
    firstContactSla: {
      met,
      missed,
      rate: percent(met, met + missed),
      notApplicable: r?.slaNotApplicable ?? 0,
      notRecorded: r?.slaNotRecorded ?? 0,
    },
    assignments: { received: f.assignments.get(k)?.received ?? 0 },
  };
}

/** Drill-down queries for a range, narrowed to one agent's attribution when given. */
function drillFor(range: { from: string; to: string }, agent: string | null): Drill {
  const r = { from: range.from, to: range.to };
  const owner = agent ?? undefined;
  const withOwner = (param: string, q: DrillQuery): DrillQuery =>
    owner ? { ...q, [param]: owner } : q;
  return {
    leadsCreated: withOwner('assignedTo', { ...r, dateField: 'createdAt' }),
    contacted: withOwner('assignedTo', { ...r, dateField: 'createdAt', reached: 'contacted' }),
    qualified: withOwner('assignedTo', { ...r, dateField: 'createdAt', reached: 'qualified' }),
    wonNow: withOwner('assignedTo', { ...r, dateField: 'createdAt', status: 'won' }),
    won: withOwner('closedOwner', { ...r, dateField: 'closedAt', status: 'won' }),
    lost: withOwner('closedOwner', { ...r, dateField: 'closedAt', status: 'lost' }),
    firstContactsMade: withOwner('firstContactBy', { ...r, dateField: 'firstContactAt' }),
    firstContactsOwned: withOwner('firstContactOwner', { ...r, dateField: 'firstContactAt' }),
    slaMet: withOwner('firstContactOwner', { ...r, dateField: 'firstContactAt', sla: 'met' }),
    slaMissed: withOwner('firstContactOwner', {
      ...r,
      dateField: 'firstContactAt',
      sla: 'missed',
    }),
    ...(owner ? { assignmentsReceived: { ...r, assignedInRange: owner } } : {}),
  };
}

/** Unassigned has no id: its drill-downs use "unassigned" (not for actor / workload). */
function drillForUnassigned(range: { from: string; to: string }): Drill {
  const d = drillFor(range, 'unassigned');
  delete d.firstContactsMade;
  delete d.assignmentsReceived;
  return d;
}

export function createPeriodReportService() {
  async function context(tenantIdRaw: string, agentIdRaw: string | undefined) {
    const tenant = await Tenant.findById(new Types.ObjectId(tenantIdRaw)).orFail();
    const agentId = agentIdRaw ? new Types.ObjectId(agentIdRaw) : null;
    if (agentId && !(await User.exists({ _id: agentId, role: 'agent' }))) {
      throw new AppError(404, 'NOT_FOUND', 'Agent not found');
    }
    const dealValue = dealValueOf(tenant);
    const now = new Date();
    const envelope: Envelope = {
      timezone: tenant.timezone,
      asOf: now.toISOString(),
      boundaryNote: BOUNDARY_NOTE,
      currency: { code: tenant.currency, minorUnits: minorUnitsOf(tenant.currency) },
      dealValue,
    };
    return { tenant, agentId, now, envelope, amounts: dealValue.enabled };
  }

  async function periods(
    tenantId: string,
    query: { granularity: Granularity; from: string; to: string; agentId?: string | undefined },
  ): Promise<PeriodsReport> {
    const { tenant, agentId, now, envelope, amounts } = await context(tenantId, query.agentId);
    const list = periodsBetween(query.granularity, query.from, query.to, tenant.timezone, now);
    const first = list[0];
    const last = list[list.length - 1];
    if (!first || !last) throw new Error('periodsBetween returned no periods');
    const scope: Scope = { start: first.start, next: last.next, agentId };
    const legacy = await legacyQualifiedLeadIds(first.start);
    const [byPeriod, total] = await Promise.all([
      families(scope, { by: 'period', periods: list }, legacy),
      families(scope, { by: 'total' }, legacy),
    ]);
    const agent = agentId?.toString() ?? null;
    return {
      ...envelope,
      granularity: query.granularity,
      from: query.from,
      to: query.to,
      filters: { agentId: agent },
      periods: list.map((p) => ({
        period: p.period,
        partial: p.partial,
        start: p.start.toISOString(),
        end: new Date(p.next.getTime() - 1).toISOString(),
        ...metricsFor(byPeriod, p.period, amounts),
        drill: drillFor(p, agent),
      })),
      totals: {
        ...metricsFor(total, 'all', amounts),
        drill: drillFor({ from: first.from, to: last.to }, agent),
      },
    };
  }

  async function detail(
    tenantId: string,
    query: { period: string; agentId?: string | undefined },
  ): Promise<PeriodDetail> {
    const { tenant, agentId, now, envelope, amounts } = await context(tenantId, query.agentId);
    const granularity = granularityOf(query.period);
    if (!granularity) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed', {
        period: ['Use the format YYYY-MM or YYYY'],
      });
    }
    const [p] = periodsBetween(granularity, query.period, query.period, tenant.timezone, now);
    if (!p) throw new Error('periodsBetween returned no period');
    const scope: Scope = { start: p.start, next: p.next, agentId };
    const legacy = await legacyQualifiedLeadIds(p.start);
    const agent = agentId?.toString() ?? null;

    const [total, byAgent, bySource, statusRows, lostRows, sourceLabels, openRows, nowCounts] =
      await Promise.all([
        families(scope, { by: 'total' }, legacy),
        families(scope, { by: 'agent' }, legacy),
        families(scope, { by: 'source' }, legacy),
        Lead.aggregate<{ _id: LeadStatus; count: number }>([
          {
            $match: {
              isDeleted: false,
              createdAt: inRange(p.start, p.next),
              ...(agentId ? { assignedTo: agentId } : {}),
            },
          },
          { $group: { _id: '$status', count: { $sum: 1 } } },
        ]),
        Lead.aggregate<{ _id: string | null; count: number }>([
          {
            $match: {
              isDeleted: false,
              status: 'lost',
              closedAt: inRange(p.start, p.next),
              ...(agentId ? { $and: [closedOwnerIs(agentId)] } : {}),
            },
          },
          { $group: { _id: { $ifNull: ['$lostReason', null] }, count: { $sum: 1 } } },
          { $sort: { count: -1, _id: 1 } },
        ]),
        // The most frequent spelling of each source, for its label.
        Lead.aggregate<{ _id: { key: string; raw: string }; count: number }>([
          {
            $match: {
              isDeleted: false,
              $or: [
                { createdAt: inRange(p.start, p.next) },
                { closedAt: inRange(p.start, p.next) },
                { firstContactAt: inRange(p.start, p.next) },
              ],
            },
          },
          {
            $group: {
              _id: { key: SOURCE_KEY, raw: { $trim: { input: { $ifNull: ['$source', ''] } } } },
              count: { $sum: 1 },
            },
          },
        ]),
        Lead.aggregate<{ _id: Types.ObjectId | null; open: number; overdue: number }>([
          { $match: { isDeleted: false, status: { $in: [...OPEN_STATUSES] } } },
          {
            $group: {
              _id: '$assignedTo',
              open: { $sum: 1 },
              overdue: { $sum: { $cond: [{ $eq: ['$flags.overdue', true] }, 1, 0] } },
            },
          },
        ]),
        Promise.all([
          Lead.countDocuments({
            isDeleted: false,
            'flags.overdue': true,
            ...(agentId ? { assignedTo: agentId } : {}),
          }),
          Lead.countDocuments({
            isDeleted: false,
            'flags.stale': true,
            ...(agentId ? { assignedTo: agentId } : {}),
          }),
          agentId ? 0 : Lead.countDocuments({ isDeleted: false, 'flags.needsAssignment': true }),
        ]),
      ]);

    const totals = metricsFor(total, 'all', amounts);
    const byStatus = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0])) as Record<
      LeadStatus,
      number
    >;
    for (const row of statusRows) byStatus[row._id] = row.count;
    const openBy = new Map(openRows.map((r) => [r._id?.toString() ?? NONE, r]));

    // People: every active agent, plus anyone credited with something in this period.
    const credited = new Set<string>();
    for (const map of [
      byAgent.cohort,
      byAgent.outcomes,
      byAgent.responsibility,
      byAgent.made,
      byAgent.work,
      byAgent.assignments,
    ]) {
      for (const k of map.keys()) if (k !== NONE && Types.ObjectId.isValid(k)) credited.add(k);
    }
    const people = await User.find(
      agentId
        ? { _id: agentId }
        : {
            $or: [
              { _id: { $in: [...credited].map((k) => new Types.ObjectId(k)) } },
              { role: 'agent', status: 'active' },
            ],
          },
    )
      .select('name status role')
      .sort({ name: 1 });

    const range = { from: p.from, to: p.to };
    const agents: AgentDetailRow[] = people
      .filter((u) => u.role === 'agent')
      .map((u) => ({
        agentId: u.id,
        name: u.name,
        status: u.status,
        ...metricsFor(byAgent, u.id, amounts),
        openNow: openBy.get(u.id)?.open ?? 0,
        overdueNow: openBy.get(u.id)?.overdue ?? 0,
        drill: drillFor(range, u.id),
      }));
    const unassigned = metricsFor(byAgent, NONE, amounts);
    const anyUnassigned =
      !agentId &&
      (unassigned.cohort.leadsCreated > 0 ||
        unassigned.outcomes.won + unassigned.outcomes.lost > 0 ||
        unassigned.firstContact.owned > 0);
    if (anyUnassigned) {
      agents.push({
        agentId: null,
        name: 'Unassigned',
        status: null,
        ...unassigned,
        // Contact work and workload are never credited to "nobody".
        contactWork: { firstContactsMade: 0, callsLogged: 0, messagesLogged: 0 },
        assignments: { received: 0 },
        openNow: openBy.get(NONE)?.open ?? 0,
        overdueNow: 0,
        drill: drillForUnassigned(range),
      });
    }
    const contributors: ContributorRow[] = agentId
      ? []
      : people
          .filter((u) => u.role !== 'agent')
          .map((u) => ({
            userId: u.id,
            name: u.name,
            role: u.role,
            firstContactsMade: byAgent.made.get(u.id)?.made ?? 0,
            callsLogged: byAgent.work.get(u.id)?.calls ?? 0,
            messagesLogged: byAgent.work.get(u.id)?.messages ?? 0,
            drill: {
              firstContactsMade: { ...range, dateField: 'firstContactAt', firstContactBy: u.id },
            },
          }))
          .filter((c) => c.firstContactsMade + c.callsLogged + c.messagesLogged > 0);

    const labels = new Map<string, { raw: string; count: number }>();
    for (const row of sourceLabels) {
      const best = labels.get(row._id.key);
      if (!best || row.count > best.count || (row.count === best.count && row._id.raw < best.raw)) {
        labels.set(row._id.key, { raw: row._id.raw, count: row.count });
      }
    }
    const sourceKeys = new Set([
      ...bySource.cohort.keys(),
      ...bySource.outcomes.keys(),
      ...bySource.responsibility.keys(),
    ]);
    const sources: SourceRow[] = [...sourceKeys]
      .map((k) => {
        const m = metricsFor(bySource, k, amounts);
        return {
          source: k === NONE ? null : k,
          label: k === NONE ? '(none)' : (labels.get(k)?.raw ?? k),
          leadsCreated: m.cohort.leadsCreated,
          wonNow: m.cohort.wonNow,
          conversion: m.cohort.conversion,
          won: m.outcomes.won,
          lost: m.outcomes.lost,
          wonValue: m.outcomes.wonValue,
          firstContactsOwned: m.firstContact.owned,
          slaMet: m.firstContactSla.met,
          slaMissed: m.firstContactSla.missed,
          slaRate: m.firstContactSla.rate,
        };
      })
      .sort((a, b) => b.leadsCreated - a.leadsCreated || a.label.localeCompare(b.label));

    return {
      ...envelope,
      period: p.period,
      granularity,
      partial: p.partial,
      start: p.start.toISOString(),
      end: new Date(p.next.getTime() - 1).toISOString(),
      filters: { agentId: agent },
      totals: { ...totals, drill: drillFor(range, agent) },
      funnel: [
        { stage: 'new', count: totals.cohort.leadsCreated },
        { stage: 'contacted', count: totals.cohort.contacted },
        { stage: 'qualified', count: totals.cohort.qualified },
        { stage: 'won', count: totals.cohort.wonNow },
      ],
      byStatus,
      agents,
      contributors,
      sources,
      lostReasons: lostRows.map((r) => ({ reason: r._id, count: r.count })),
      now: {
        asOf: now.toISOString(),
        overdue: nowCounts[0],
        stale: nowCounts[1],
        needsAssignment: nowCounts[2],
      },
    };
  }

  /**
   * The Reports page trend chart: day buckets for a month, month buckets for a year, from the
   * same calculation as /reports/periods. Days / months still in the future are left out.
   */
  async function trends(
    tenantId: string,
    query: {
      granularity: 'day' | 'month';
      from: string;
      to: string;
      agentId?: string | undefined;
    },
  ): Promise<TrendsReport> {
    const tenant = await Tenant.findById(new Types.ObjectId(tenantId)).orFail();
    const g = query.granularity;
    const toKey = (day: string) => (g === 'day' ? day : day.slice(0, 7));
    const current = currentPeriod(g, tenant.timezone, new Date());
    const from = toKey(query.from);
    const wanted = toKey(query.to);
    const to = wanted > current ? current : wanted;
    if (from > to) {
      const { envelope } = await context(tenantId, query.agentId);
      return {
        ...envelope,
        granularity: g,
        from: query.from,
        to: query.to,
        filters: { agentId: query.agentId ?? null },
        buckets: [],
      };
    }
    const report = await periods(tenantId, { granularity: g, from, to, agentId: query.agentId });
    const { periods: rows, ...envelope } = report;
    return {
      timezone: envelope.timezone,
      asOf: envelope.asOf,
      boundaryNote: envelope.boundaryNote,
      currency: envelope.currency,
      dealValue: envelope.dealValue,
      granularity: g,
      from: query.from,
      to: query.to,
      filters: envelope.filters,
      buckets: rows.map((row) => ({
        key: row.period,
        label: periodLabel(row.period, g),
        partial: row.partial,
        leads: row.cohort.leadsCreated,
        contacted: row.cohort.contacted,
        won: row.outcomes.won,
        lost: row.outcomes.lost,
        ...(row.outcomes.wonValue === null ? {} : { wonValue: row.outcomes.wonValue }),
      })),
    };
  }

  return { periods, detail, trends };
}
export type PeriodReportService = ReturnType<typeof createPeriodReportService>;

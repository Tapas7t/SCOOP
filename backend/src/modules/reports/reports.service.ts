// Dashboard reports (PRD §4.9 REP-1..REP-3). Two clocks, labelled as such in the UI:
//   - Created in the period (createdAt): lead counts, the pipeline/funnel, statuses, sources,
//     contacted, conversion (share of those leads that are Won now) and first-contact times.
//   - Closed in the period (closedAt): Won and Lost counts, Won value and lost reasons.
// Plus "right now" numbers that ignore the period: overdue / stale / needing an agent.
// Agent attribution: "assigned" and conversion are by current owner (assignedTo); "contacted"
// credits whose lead it was at the first contact (firstContactOwner, so an admin's call counts
// for that agent; nobody's → Unassigned); Won / Lost credit whose lead it was when it closed
// (closedOwner). Leads from before those fields existed fall back to assignedTo (unchanged
// policy for older leads). Who actually did it stays in firstContactBy / closedBy and history.
// Aggregates start with the tenant $match the tenantScope plugin puts first. "Lost after being
// Qualified" comes from one indexed query on the business's activities first (no per-lead
// $lookup: that made the 90-day dashboard take seconds at 50,000 leads; see perf:check).
// Day boundaries are computed on the server in the business time zone.
import { Types } from 'mongoose';
import { AppError } from '../../utils/AppError.js';
import { rangeBounds } from '../../utils/dateRange.js';
import { Activity } from '../leads/activity.model.js';
import { FollowUp } from '../followUps/followUp.model.js';
import { Lead } from '../leads/lead.model.js';
import { LEAD_STATUSES, OPEN_STATUSES, type LeadStatus } from '../leads/lead.rules.js';
import { Tenant } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import { addDays, dateKeyIn, endOfDayIn, startOfDayIn } from '../../utils/timezone.js';
import type { SummaryQuery } from './reports.schemas.js';

export interface AgentRow {
  agentId: string | null;
  name: string;
  status: 'active' | 'invited' | 'deactivated' | null;
  /** Leads created in the period and assigned to the agent. */
  assigned: number;
  contacted: number;
  /** Closed in the period (closedAt). */
  won: number;
  lost: number;
  /** Of the leads assigned (created in the period), the share that is Won now. */
  conversion: number | null;
  /** Median ms from assignment to first call/message, leads created in the period. */
  medianFirstContactMs: number | null;
  /** Right now: the agent's leads flagged Overdue. */
  overdue: number;
}

export interface ReportSummary {
  range: { from: string; to: string; timezone: string };
  totals: {
    /** Created in the period. */
    leads: number;
    open: number;
    /** Closed in the period. */
    won: number;
    lost: number;
    /** Paise, of leads Won in the period. */
    wonValue: number;
    /** Leads created in the period that are Won now, in percent; null with no leads. */
    conversion: number | null;
  };
  byStatus: Record<LeadStatus, number>;
  funnel: { stage: 'new' | 'contacted' | 'qualified' | 'won'; count: number }[];
  agents: AgentRow[];
  /** Created in the period, by source (null = none recorded), most first. */
  bySource: { source: string | null; leads: number; won: number }[];
  /** Lost in the period, by reason, most first. */
  byLostReason: { reason: string | null; count: number }[];
  /** Right now, whatever the period: leads that need action. */
  attention: { overdue: number; stale: number; needsAssignment: number };
}

export interface MyStats {
  /** Calls logged by the agent today (business time zone). */
  callsToday: number;
  /** Pending follow-ups due by the end of today (late ones included). */
  followUpsDue: number;
  /** The agent's leads Won since the 1st of this month. */
  wonThisMonth: number;
  wonValueThisMonth: number;
}

interface CohortFacet {
  totals: { leads: number; contacted: number; qualified: number; won: number }[];
  byStatus: { _id: LeadStatus; count: number }[];
  agents: {
    _id: Types.ObjectId | null;
    assigned: number;
    won: number;
    firstContact: number[];
  }[];
  bySource: { _id: string | null; leads: number; won: number }[];
  contactedBy: { _id: Types.ObjectId | null; count: number }[];
}

interface ClosedFacet {
  totals: { won: number; lost: number; wonValue: number }[];
  agents: { _id: Types.ObjectId | null; won: number; lost: number }[];
  byLostReason: { _id: string | null; count: number }[];
}

const percent = (part: number, whole: number) =>
  whole === 0 ? null : Math.round((part / whole) * 1000) / 10;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : Math.round(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
}

const sum = (cond: unknown) => ({ $sum: { $cond: [cond, 1, 0] } });
/** Whose first contact it is: the owner at that contact; assignedTo for leads from before. */
const FIRST_CONTACT_OWNER = {
  $cond: [
    { $eq: [{ $type: '$firstContactOwner' }, 'missing'] },
    '$assignedTo',
    '$firstContactOwner',
  ],
};
/** Whose closed lead it is: the owner when it closed; assignedTo for leads closed before that. */
const CLOSED_OWNER = {
  $cond: [{ $eq: [{ $type: '$closedOwner' }, 'missing'] }, '$assignedTo', '$closedOwner'],
};

export function createReportsService() {
  async function summary(tenantIdRaw: string, query: SummaryQuery): Promise<ReportSummary> {
    const tenantId = new Types.ObjectId(tenantIdRaw);
    const tenant = await Tenant.findById(tenantId).orFail();
    const timezone = tenant.timezone;
    const to = query.to ?? dateKeyIn(timezone);
    const from = query.from ?? addDays(to, -29);
    const bounds = rangeBounds(timezone, from, to);
    const agentId = query.agentId ? new Types.ObjectId(query.agentId) : null;
    if (agentId && !(await User.exists({ _id: agentId, role: 'agent' }))) {
      throw new AppError(404, 'NOT_FOUND', 'Agent not found');
    }
    const forAgent = agentId ? { assignedTo: agentId } : {};
    // Closed leads belong to whoever owned them at closing (see CLOSED_OWNER).
    const forClosedAgent = agentId
      ? {
          $or: [{ closedOwner: agentId }, { closedOwner: { $exists: false }, assignedTo: agentId }],
        }
      : {};

    // A Lost lead counts as having reached Qualified when its history says so. Such a change
    // happens after the lead was created, so only activities since the range start matter.
    const qualifiedBefore = await Activity.distinct('leadId', {
      type: 'status_changed',
      'payload.to': 'qualified',
      createdAt: { $gte: bounds.$gte },
    });

    const [cohortResult, closedResult, overdueByAgent, attention] = await Promise.all([
      Lead.aggregate<CohortFacet>([
        { $match: { isDeleted: false, createdAt: bounds, ...forAgent } },
        {
          $project: {
            assignedTo: 1,
            status: 1,
            source: 1,
            contactCredit: FIRST_CONTACT_OWNER,
            contacted: {
              $or: [
                { $ne: [{ $ifNull: ['$firstContactAt', null] }, null] },
                { $in: ['$status', ['contacted', 'qualified', 'won']] },
              ],
            },
            qualified: {
              $or: [
                { $in: ['$status', ['qualified', 'won']] },
                { $and: [{ $eq: ['$status', 'lost'] }, { $in: ['$_id', qualifiedBefore] }] },
              ],
            },
            won: { $eq: ['$status', 'won'] },
            firstContactMs: {
              $cond: [
                {
                  $and: [
                    { $ne: [{ $ifNull: ['$firstContactAt', null] }, null] },
                    { $ne: [{ $ifNull: ['$assignedAt', null] }, null] },
                    { $gte: ['$firstContactAt', '$assignedAt'] },
                  ],
                },
                { $subtract: ['$firstContactAt', '$assignedAt'] },
                null,
              ],
            },
          },
        },
        {
          $facet: {
            totals: [
              {
                $group: {
                  _id: null,
                  leads: { $sum: 1 },
                  contacted: sum('$contacted'),
                  qualified: sum('$qualified'),
                  won: sum('$won'),
                },
              },
            ],
            byStatus: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
            contactedBy: [
              { $match: { contacted: true } },
              { $group: { _id: '$contactCredit', count: { $sum: 1 } } },
            ],
            agents: [
              {
                $group: {
                  _id: '$assignedTo',
                  assigned: { $sum: 1 },
                  won: sum('$won'),
                  // $push skips missing values; nulls are filtered below.
                  firstContact: { $push: '$firstContactMs' },
                },
              },
            ],
            bySource: [
              {
                $group: {
                  _id: { $ifNull: ['$source', null] },
                  leads: { $sum: 1 },
                  won: sum('$won'),
                },
              },
              { $sort: { leads: -1, _id: 1 } },
            ],
          },
        },
      ]),
      Lead.aggregate<ClosedFacet>([
        {
          $match: {
            isDeleted: false,
            status: { $in: ['won', 'lost'] },
            closedAt: bounds,
            ...forClosedAgent,
          },
        },
        {
          $facet: {
            totals: [
              {
                $group: {
                  _id: null,
                  won: sum({ $eq: ['$status', 'won'] }),
                  lost: sum({ $eq: ['$status', 'lost'] }),
                  wonValue: {
                    $sum: {
                      $cond: [{ $eq: ['$status', 'won'] }, { $ifNull: ['$wonValue', 0] }, 0],
                    },
                  },
                },
              },
            ],
            agents: [
              {
                $group: {
                  _id: CLOSED_OWNER,
                  won: sum({ $eq: ['$status', 'won'] }),
                  lost: sum({ $eq: ['$status', 'lost'] }),
                },
              },
            ],
            byLostReason: [
              { $match: { status: 'lost' } },
              { $group: { _id: { $ifNull: ['$lostReason', null] }, count: { $sum: 1 } } },
              { $sort: { count: -1, _id: 1 } },
            ],
          },
        },
      ]),
      Lead.aggregate<{ _id: Types.ObjectId | null; count: number }>([
        { $match: { isDeleted: false, 'flags.overdue': true, ...forAgent } },
        { $group: { _id: '$assignedTo', count: { $sum: 1 } } },
      ]),
      Promise.all([
        Lead.countDocuments({ isDeleted: false, 'flags.overdue': true, ...forAgent }),
        Lead.countDocuments({ isDeleted: false, 'flags.stale': true, ...forAgent }),
        agentId ? 0 : Lead.countDocuments({ isDeleted: false, 'flags.needsAssignment': true }),
      ]),
    ]);

    const cohort = cohortResult[0];
    const closed = closedResult[0];
    const t = cohort?.totals[0] ?? { leads: 0, contacted: 0, qualified: 0, won: 0 };
    const c = closed?.totals[0] ?? { won: 0, lost: 0, wonValue: 0 };
    const byStatus = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0])) as Record<
      LeadStatus,
      number
    >;
    for (const row of cohort?.byStatus ?? []) byStatus[row._id] = row.count;

    // Every active agent gets a row (zeros included); others only if they had leads.
    const key = (id: Types.ObjectId | null) => id?.toString() ?? 'none';
    const cohortBy = new Map((cohort?.agents ?? []).map((g) => [key(g._id), g]));
    const closedBy = new Map((closed?.agents ?? []).map((g) => [key(g._id), g]));
    const overdueBy = new Map(overdueByAgent.map((g) => [key(g._id), g.count]));
    const contactedBy = new Map((cohort?.contactedBy ?? []).map((g) => [key(g._id), g.count]));
    const ids = [...cohortBy.keys(), ...closedBy.keys(), ...overdueBy.keys()]
      .filter((k) => k !== 'none')
      .map((k) => new Types.ObjectId(k));
    const contactIds = [...contactedBy.keys()]
      .filter((k) => k !== 'none')
      .map((k) => new Types.ObjectId(k));
    const people = await User.find(
      agentId
        ? { _id: agentId }
        : {
            $or: [
              { _id: { $in: ids } },
              { role: 'agent', status: 'active' },
              // An agent whose first-contact credit is all they have left on these leads.
              { _id: { $in: contactIds }, role: 'agent' },
            ],
          },
    )
      .select('name status')
      .sort({ name: 1 });

    const row = (k: string, base: Pick<AgentRow, 'agentId' | 'name' | 'status'>): AgentRow => {
      const g = cohortBy.get(k);
      const assigned = g?.assigned ?? 0;
      return {
        ...base,
        assigned,
        contacted: contactedBy.get(k) ?? 0,
        won: closedBy.get(k)?.won ?? 0,
        lost: closedBy.get(k)?.lost ?? 0,
        conversion: percent(g?.won ?? 0, assigned),
        medianFirstContactMs: median(
          (g?.firstContact ?? []).filter((v): v is number => typeof v === 'number'),
        ),
        overdue: overdueBy.get(k) ?? 0,
      };
    };
    const agents = people.map((p) => row(p.id, { agentId: p.id, name: p.name, status: p.status }));
    agents.sort((a, b) => b.assigned - a.assigned || a.name.localeCompare(b.name));
    if (cohortBy.has('none') || closedBy.has('none') || contactedBy.has('none')) {
      agents.push(row('none', { agentId: null, name: 'Unassigned', status: null }));
    }

    return {
      range: { from, to, timezone },
      totals: {
        leads: t.leads,
        open: OPEN_STATUSES.reduce((n, s) => n + byStatus[s], 0),
        won: c.won,
        lost: c.lost,
        wonValue: c.wonValue,
        conversion: percent(t.won, t.leads),
      },
      byStatus,
      funnel: [
        { stage: 'new', count: t.leads },
        { stage: 'contacted', count: t.contacted },
        { stage: 'qualified', count: t.qualified },
        { stage: 'won', count: t.won },
      ],
      agents,
      bySource: (cohort?.bySource ?? []).map((s) => ({
        source: s._id,
        leads: s.leads,
        won: s.won,
      })),
      byLostReason: (closed?.byLostReason ?? []).map((r) => ({ reason: r._id, count: r.count })),
      attention: { overdue: attention[0], stale: attention[1], needsAssignment: attention[2] },
    };
  }

  /** REP-5: the signed-in agent's own numbers, on the business's calendar. */
  async function myStats(tenantIdRaw: string, userIdRaw: string): Promise<MyStats> {
    const tenant = await Tenant.findById(tenantIdRaw).orFail();
    const timezone = tenant.timezone;
    const userId = new Types.ObjectId(userIdRaw);
    const now = new Date();
    const today = dateKeyIn(timezone, now);
    const monthStart = startOfDayIn(timezone, `${today.slice(0, 8)}01`);
    const [callsToday, followUpsDue, won] = await Promise.all([
      Activity.countDocuments({
        actorId: userId,
        type: 'call',
        createdAt: { $gte: startOfDayIn(timezone, today) },
      }),
      FollowUp.countDocuments({
        agentId: userId,
        status: 'pending',
        dueAt: { $lte: endOfDayIn(timezone, now) },
      }),
      Lead.aggregate<{ count: number; value: number }>([
        {
          $match: {
            isDeleted: false,
            $or: [{ closedOwner: userId }, { closedOwner: { $exists: false }, assignedTo: userId }],
            status: 'won',
            closedAt: { $gte: monthStart },
          },
        },
        {
          $group: { _id: null, count: { $sum: 1 }, value: { $sum: { $ifNull: ['$wonValue', 0] } } },
        },
      ]),
    ]);
    return {
      callsToday,
      followUpsDue,
      wonThisMonth: won[0]?.count ?? 0,
      wonValueThisMonth: won[0]?.value ?? 0,
    };
  }

  return { summary, myStats };
}
export type ReportsService = ReturnType<typeof createReportsService>;

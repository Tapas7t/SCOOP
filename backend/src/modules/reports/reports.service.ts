// Dashboard reports (PRD §4.9 REP-1, part of REP-2). Cohort view: every number is about the
// leads CREATED in the range, so the funnel and the agent table add up. Aggregates start with
// the tenant $match the tenantScope plugin puts first; the $lookup into activities carries its
// own explicit tenantId match, because sub-pipelines are not scoped by the plugin.
import { Types } from 'mongoose';
import { AppError } from '../../utils/AppError.js';
import { rangeBounds } from '../../utils/dateRange.js';
import { Lead } from '../leads/lead.model.js';
import { LEAD_STATUSES, type LeadStatus } from '../leads/lead.rules.js';
import { Tenant } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import { addDays, dateKeyIn } from '../../utils/timezone.js';
import type { SummaryQuery } from './reports.schemas.js';

export interface AgentRow {
  agentId: string | null;
  name: string;
  status: 'active' | 'invited' | 'deactivated' | null;
  assigned: number;
  contacted: number;
  won: number;
  lost: number;
  /** won / assigned, in percent with one decimal; null when nothing was assigned. */
  conversion: number | null;
}

export interface ReportSummary {
  range: { from: string; to: string; timezone: string };
  totals: {
    leads: number;
    open: number;
    won: number;
    lost: number;
    /** Paise. */
    wonValue: number;
    /** won / leads in percent, one decimal; null with no leads. */
    conversion: number | null;
  };
  byStatus: Record<LeadStatus, number>;
  funnel: { stage: 'new' | 'contacted' | 'qualified' | 'won'; count: number }[];
  agents: AgentRow[];
  /** Right now, whatever the date range (PRD REP-3, SLA): leads that need action. */
  attention: { overdue: number; stale: number; needsAssignment: number };
}

interface FacetResult {
  totals: {
    leads: number;
    contacted: number;
    qualified: number;
    won: number;
    lost: number;
    wonValue: number;
  }[];
  byStatus: { _id: LeadStatus; count: number }[];
  agents: {
    _id: Types.ObjectId | null;
    assigned: number;
    contacted: number;
    won: number;
    lost: number;
  }[];
}

const percent = (part: number, whole: number) =>
  whole === 0 ? null : Math.round((part / whole) * 1000) / 10;

export function createReportsService() {
  async function summary(tenantIdRaw: string, query: SummaryQuery): Promise<ReportSummary> {
    const tenantId = new Types.ObjectId(tenantIdRaw);
    const tenant = await Tenant.findById(tenantId).orFail();
    const timezone = tenant.timezone;
    const to = query.to ?? dateKeyIn(timezone);
    const from = query.from ?? addDays(to, -29);
    const agentId = query.agentId ? new Types.ObjectId(query.agentId) : null;
    if (agentId && !(await User.exists({ _id: agentId, role: 'agent' }))) {
      throw new AppError(404, 'NOT_FOUND', 'Agent not found');
    }

    const sum = (cond: unknown) => ({ $sum: { $cond: [cond, 1, 0] } });
    const [result] = await Lead.aggregate<FacetResult>([
      // (tenantScope puts { $match: { tenantId } } before this stage.)
      {
        $match: {
          isDeleted: false,
          createdAt: rangeBounds(timezone, from, to),
          ...(agentId ? { assignedTo: agentId } : {}),
        },
      },
      // A Lost lead may have been Qualified before; look that up in its history.
      {
        $lookup: {
          from: 'activities',
          let: { leadId: '$_id', status: '$status' },
          pipeline: [
            {
              $match: {
                tenantId,
                type: 'status_changed',
                'payload.to': 'qualified',
                $expr: { $and: [{ $eq: ['$leadId', '$$leadId'] }, { $eq: ['$$status', 'lost'] }] },
              },
            },
            { $limit: 1 },
            { $project: { _id: 1 } },
          ],
          as: 'qualifiedBefore',
        },
      },
      {
        $project: {
          assignedTo: 1,
          status: 1,
          wonValue: 1,
          contacted: {
            $or: [
              { $ne: [{ $ifNull: ['$firstContactAt', null] }, null] },
              { $in: ['$status', ['contacted', 'qualified', 'won']] },
            ],
          },
          qualified: {
            $or: [
              { $in: ['$status', ['qualified', 'won']] },
              { $gt: [{ $size: '$qualifiedBefore' }, 0] },
            ],
          },
          won: { $eq: ['$status', 'won'] },
          lost: { $eq: ['$status', 'lost'] },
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
                lost: sum('$lost'),
                wonValue: { $sum: { $cond: ['$won', { $ifNull: ['$wonValue', 0] }, 0] } },
              },
            },
          ],
          byStatus: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
          agents: [
            {
              $group: {
                _id: '$assignedTo',
                assigned: { $sum: 1 },
                contacted: sum('$contacted'),
                won: sum('$won'),
                lost: sum('$lost'),
              },
            },
          ],
        },
      },
    ]);

    const t = result?.totals[0] ?? {
      leads: 0,
      contacted: 0,
      qualified: 0,
      won: 0,
      lost: 0,
      wonValue: 0,
    };
    const byStatus = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0])) as Record<
      LeadStatus,
      number
    >;
    for (const row of result?.byStatus ?? []) byStatus[row._id] = row.count;

    // Every active agent gets a row (zeros included); others only if they had leads.
    const groups = result?.agents ?? [];
    const agentIds = groups.flatMap((g) => (g._id ? [g._id] : []));
    const people = await User.find(
      agentId
        ? { _id: agentId }
        : { $or: [{ _id: { $in: agentIds } }, { role: 'agent', status: 'active' }] },
    )
      .select('name status')
      .sort({ name: 1 });
    const byId = new Map(groups.map((g) => [g._id?.toString() ?? 'none', g]));
    const agents: AgentRow[] = people.map((p) => {
      const g = byId.get(p.id);
      const assigned = g?.assigned ?? 0;
      const won = g?.won ?? 0;
      return {
        agentId: p.id,
        name: p.name,
        status: p.status,
        assigned,
        contacted: g?.contacted ?? 0,
        won,
        lost: g?.lost ?? 0,
        conversion: percent(won, assigned),
      };
    });
    agents.sort((a, b) => b.assigned - a.assigned || a.name.localeCompare(b.name));
    const live = { isDeleted: false, ...(agentId ? { assignedTo: agentId } : {}) };
    const [overdue, stale, needsAssignment] = await Promise.all([
      Lead.countDocuments({ ...live, 'flags.overdue': true }),
      Lead.countDocuments({ ...live, 'flags.stale': true }),
      agentId ? 0 : Lead.countDocuments({ isDeleted: false, 'flags.needsAssignment': true }),
    ]);
    const unassigned = byId.get('none');
    if (unassigned) {
      agents.push({
        agentId: null,
        name: 'Unassigned',
        status: null,
        assigned: unassigned.assigned,
        contacted: unassigned.contacted,
        won: unassigned.won,
        lost: unassigned.lost,
        conversion: percent(unassigned.won, unassigned.assigned),
      });
    }

    return {
      range: { from, to, timezone },
      totals: {
        leads: t.leads,
        open: t.leads - t.won - t.lost,
        won: t.won,
        lost: t.lost,
        wonValue: t.wonValue,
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
      attention: { overdue, stale, needsAssignment },
    };
  }

  return { summary };
}
export type ReportsService = ReturnType<typeof createReportsService>;

// Lead distribution (PRD §4.4). Round-robin across eligible agents: active, Available and below
// their open-lead cap (User.leadCap, else the business default, else no cap). The pointer is
// saved on the tenant, so each run continues the rotation where the last one stopped
// (imports, bulk "auto" assign, deactivation handover). Every assignment writes an activity.
// Runs inside the caller's tenant context, as one transaction (joining the caller's, if any):
// the rotation is claimed first, so concurrent runs for a business take turns (see rrRevision).
import { Types } from 'mongoose';
import { getTenantContext } from '../../db/tenantContext.js';
import { afterCommit, inTransaction } from '../../db/transaction.js';
import { announceAssignments } from '../../realtime/announce.js';
import { AppError } from '../../utils/AppError.js';
import { FollowUp } from '../followUps/followUp.model.js';
import { Activity } from '../leads/activity.model.js';
import { Lead } from '../leads/lead.model.js';
import { OPEN_STATUSES } from '../leads/lead.rules.js';
import { lockTeam } from '../tenants/teamLock.js';
import { Tenant } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';

export type AssignmentReason = 'manual' | 'import' | 'user_deactivated' | 'rule';

export interface EligibleAgent {
  id: Types.ObjectId;
  name: string;
  openLeads: number;
  /** Leads they can still take; Infinity without a cap. */
  remaining: number;
}

interface LeadRef {
  _id: Types.ObjectId;
  assignedTo?: Types.ObjectId | null;
  /** Extra details for this lead's activity (e.g. which rule moved it). */
  meta?: Record<string, unknown>;
}

export interface DistributionResult {
  assigned: number;
  /** Leads that went back to the agent who already had them. */
  unchanged: number;
  /** Leads no eligible agent could take (untouched unless flagLeftovers). */
  leftover: Types.ObjectId[];
  perAgent: { agentId: string; name: string; count: number }[];
}

/** A new owner starts with a clean slate: their own first-contact window and stale clock. */
export const CLEARED_ON_ASSIGN = {
  'flags.needsAssignment': false,
  'flags.overdue': false,
  'flags.overdueAt': null,
  'flags.stale': false,
  'flags.staleAt': null,
} as const;

function tenantId(): Types.ObjectId {
  const ctx = getTenantContext();
  if (ctx === undefined) throw new Error('distribution must run inside runWithTenant()');
  return new Types.ObjectId(ctx.tenantId);
}

/** Agents who may receive leads now, in rotation order (by id), with their spare capacity. */
export async function eligibleAgents(): Promise<{
  agents: EligibleAgent[];
  pointer: Types.ObjectId | null;
}> {
  const tenant = await Tenant.findById(tenantId())
    .select('settings.openLeadCap rrPointer')
    .orFail();
  const defaultCap = tenant.settings?.openLeadCap ?? null;
  const users = await User.find({ role: 'agent', status: 'active', availability: 'available' })
    .select('name leadCap')
    .sort({ _id: 1 });
  if (users.length === 0) return { agents: [], pointer: tenant.rrPointer ?? null };

  const counts = await Lead.aggregate<{ _id: Types.ObjectId; n: number }>([
    {
      $match: {
        assignedTo: { $in: users.map((u) => u._id) },
        status: { $in: [...OPEN_STATUSES] },
        isDeleted: false,
      },
    },
    { $group: { _id: '$assignedTo', n: { $sum: 1 } } },
  ]);
  const open = new Map(counts.map((c) => [c._id.toString(), c.n]));
  const agents = users
    .map((u) => {
      const openLeads = open.get(u.id) ?? 0;
      const cap = u.leadCap ?? defaultCap;
      return {
        id: u._id,
        name: u.name,
        openLeads,
        remaining: cap === null ? Infinity : Math.max(0, cap - openLeads),
      };
    })
    .filter((a) => a.remaining > 0);
  return { agents, pointer: tenant.rrPointer ?? null };
}

/** Rotation order: the agents after the pointer first, then wrap around. */
function rotate(agents: EligibleAgent[], pointer: Types.ObjectId | null): EligibleAgent[] {
  if (pointer === null) return agents;
  const after = agents.findIndex((a) => a.id.toString() > pointer.toString());
  return after <= 0 ? agents : [...agents.slice(after), ...agents.slice(0, after)];
}

export function noEligibleAgent(): AppError {
  return new AppError(
    409,
    'NO_ELIGIBLE_AGENT',
    'No agent can take leads right now: every agent is away, deactivated or at their lead cap',
  );
}

/**
 * Hands the leads out round-robin. Leads nobody can take are returned in `leftover`; with
 * flagLeftovers they are also unassigned and flagged needsAssignment (the caller notifies).
 */
export async function distributeLeads(
  leads: LeadRef[],
  options: {
    actorId: string | Types.ObjectId | null;
    reason: AssignmentReason;
    importId?: Types.ObjectId;
    flagLeftovers?: boolean;
    /** Never give a lead back to the agent who has it (rule reassignment, SLA-3). */
    avoidCurrent?: boolean;
  },
): Promise<DistributionResult> {
  if (leads.length === 0) return { assigned: 0, unchanged: 0, leftover: [], perAgent: [] };
  return inTransaction(() => distributeClaimed(leads, options));
}

async function distributeClaimed(
  leads: LeadRef[],
  options: Parameters<typeof distributeLeads>[1],
): Promise<DistributionResult> {
  const result: DistributionResult = { assigned: 0, unchanged: 0, leftover: [], perAgent: [] };
  // Claim the rotation (and the team: see teamLock.ts) before reading it: a concurrent run, or
  // a deactivation, now waits for this one to commit and then re-reads.
  await lockTeam();

  const { agents, pointer } = await eligibleAgents();
  const order = rotate(agents, pointer);
  const picks = new Map<string, { agent: EligibleAgent; leads: LeadRef[] }>();
  let cursor = 0;
  let last: EligibleAgent | null = null;

  for (const lead of leads) {
    let chosen: EligibleAgent | null = null;
    for (let tries = 0; tries < order.length; tries += 1) {
      const candidate = order[(cursor + tries) % order.length];
      const sameAgent =
        options.avoidCurrent === true &&
        candidate !== undefined &&
        lead.assignedTo?.equals(candidate.id) === true;
      if (candidate && candidate.remaining > 0 && !sameAgent) {
        chosen = candidate;
        cursor = (cursor + tries + 1) % order.length;
        break;
      }
    }
    if (chosen === null) {
      result.leftover.push(lead._id);
      continue;
    }
    chosen.remaining -= 1;
    last = chosen;
    const key = chosen.id.toString();
    const entry = picks.get(key) ?? { agent: chosen, leads: [] };
    entry.leads.push(lead);
    picks.set(key, entry);
  }

  const now = new Date();
  const activities: Record<string, unknown>[] = [];
  for (const { agent, leads: mine } of picks.values()) {
    const moving = mine.filter((l) => l.assignedTo?.equals(agent.id) !== true);
    result.unchanged += mine.length - moving.length;
    result.perAgent.push({ agentId: agent.id.toString(), name: agent.name, count: mine.length });
    if (moving.length === 0) continue;
    const ids = moving.map((l) => l._id);
    await Lead.updateMany(
      { _id: { $in: ids } },
      { $set: { assignedTo: agent.id, assignedAt: now, ...CLEARED_ON_ASSIGN } },
    );
    await FollowUp.updateMany(
      { leadId: { $in: ids }, status: 'pending' },
      { $set: { agentId: agent.id } },
    );
    result.assigned += moving.length;
    for (const lead of moving) {
      activities.push({
        leadId: lead._id,
        actorId: options.actorId,
        type: lead.assignedTo ? 'reassigned' : 'assigned',
        payload: {
          from: lead.assignedTo ?? null,
          to: agent.id,
          reason: options.reason,
          method: 'round_robin',
          ...(options.importId ? { importId: options.importId } : {}),
          ...(lead.meta ?? {}),
        },
      });
    }
  }
  if (activities.length > 0) await Activity.insertMany(activities);
  const moves = [...picks.values()].map(({ agent, leads: mine }) => ({
    agentId: agent.id,
    leadIds: mine.filter((l) => l.assignedTo?.equals(agent.id) !== true).map((l) => l._id),
  }));
  await afterCommit(() => announceAssignments(moves));
  if (last) await Tenant.updateOne({ _id: tenantId() }, { $set: { rrPointer: last.id } });

  if (options.flagLeftovers && result.leftover.length > 0) {
    await Lead.updateMany(
      { _id: { $in: result.leftover } },
      { $set: { assignedTo: null, assignedAt: null, 'flags.needsAssignment': true } },
    );
  }
  return result;
}

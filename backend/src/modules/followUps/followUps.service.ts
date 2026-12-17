// Follow-ups (PRD §4.6). One pending follow-up per lead; lead.nextFollowUpAt mirrors its dueAt
// and is written in the same call, together with the activity (PRD §5 denormalisation rule).
import { Types } from 'mongoose';
import { getTenantContext } from '../../db/tenantContext.js';
import { AppError } from '../../utils/AppError.js';
import { assertTenantResource } from '../../utils/assertTenantResource.js';
import { endOfDayIn } from '../../utils/timezone.js';
import type { AuthContext } from '../auth/auth.service.js';
import { leadsChanged } from '../../realtime/hub.js';
import { Activity } from '../leads/activity.model.js';
import { Lead } from '../leads/lead.model.js';
import { OPEN_STATUSES } from '../leads/lead.rules.js';
import { Tenant } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import { FollowUp, type FollowUpDocument } from './followUp.model.js';
import type {
  ListFollowUpsQuery,
  ScheduleFollowUpBody,
  UpdateFollowUpBody,
} from './followUps.schemas.js';

type Actor = Pick<AuthContext, 'userId' | 'role'>;

function leadFilterFor(actor: Actor): Record<string, unknown> {
  return actor.role === 'agent' ? { assignedTo: new Types.ObjectId(actor.userId) } : {};
}

function followUpView(
  f: FollowUpDocument,
  lead: {
    id: string;
    name: string;
    phoneE164: string | null;
    status: string;
    doNotCall: boolean;
  } | null,
  agentName: string | null,
  now: Date,
) {
  return {
    id: f.id,
    leadId: f.leadId.toString(),
    lead,
    agent: { id: f.agentId.toString(), name: agentName ?? 'Former user' },
    dueAt: f.dueAt,
    note: f.note ?? null,
    status: f.status,
    overdue: f.status === 'pending' && f.dueAt < now,
    completedAt: f.completedAt ?? null,
    createdAt: f.createdAt,
  };
}

/**
 * Cancels a lead's pending follow-up (lead closed, deleted, ...) and clears nextFollowUpAt.
 * Writes no activity: the caller's own activity explains why.
 */
export async function cancelPendingFollowUps(leadIds: Types.ObjectId[]): Promise<void> {
  if (leadIds.length === 0) return;
  await FollowUp.updateMany(
    { leadId: { $in: leadIds }, status: 'pending' },
    { $set: { status: 'cancelled', completedAt: new Date() } },
  );
  await Lead.updateMany({ _id: { $in: leadIds } }, { $set: { nextFollowUpAt: null } });
}

/** Pending follow-ups follow their lead to its new agent. */
export async function moveFollowUps(leadIds: Types.ObjectId[], agentId: Types.ObjectId) {
  if (leadIds.length === 0) return;
  await FollowUp.updateMany({ leadId: { $in: leadIds }, status: 'pending' }, { $set: { agentId } });
}

export type FollowUpsService = ReturnType<typeof createFollowUpsService>;

export function createFollowUpsService() {
  async function schedule(leadId: string, input: ScheduleFollowUpBody, actor: Actor) {
    const lead = await assertTenantResource(Lead, leadId, {
      isDeleted: false,
      ...leadFilterFor(actor),
    });
    if (!(OPEN_STATUSES as readonly string[]).includes(lead.status)) {
      throw new AppError(400, 'INVALID_REQUEST', 'Follow-ups can only be set on open leads');
    }
    const agentId = lead.assignedTo ?? new Types.ObjectId(actor.userId);
    const existing = await FollowUp.findOne({ leadId: lead._id, status: 'pending' });
    let followUp: FollowUpDocument;
    if (existing) {
      existing.dueAt = input.dueAt;
      existing.note = input.note ?? null;
      existing.agentId = agentId;
      existing.remindedAt = null;
      existing.emailRemindedAt = null;
      followUp = await existing.save();
    } else {
      try {
        followUp = await FollowUp.create({
          leadId: lead._id,
          agentId,
          dueAt: input.dueAt,
          note: input.note ?? null,
          createdBy: actor.userId,
        });
      } catch (error) {
        // Two requests raced past the findOne: the unique partial index caught the second.
        if ((error as { code?: number }).code === 11000) {
          throw new AppError(409, 'CONFLICT', 'This lead already has a follow-up. Reload it.');
        }
        throw error;
      }
    }
    // Planning the next step is activity on the lead: the stale clock restarts (SLA-2).
    await Lead.updateOne(
      { _id: lead._id },
      {
        $set: {
          nextFollowUpAt: input.dueAt,
          lastActivityAt: new Date(),
          'flags.stale': false,
          'flags.staleAt': null,
        },
      },
    );
    leadsChanged([lead._id]);
    await Activity.create({
      leadId: lead._id,
      actorId: actor.userId,
      type: 'follow_up_set',
      payload: {
        followUpId: followUp._id,
        dueAt: input.dueAt,
        ...(existing ? { rescheduled: true } : {}),
        ...(input.note ? { note: input.note } : {}),
      },
    });
    return viewMany([followUp]).then((views) => views[0]);
  }

  async function viewMany(items: FollowUpDocument[]) {
    const now = new Date();
    const [leads, agents] = await Promise.all([
      Lead.find({ _id: { $in: items.map((f) => f.leadId) } }).select(
        'name phoneE164 status doNotCall',
      ),
      User.find({ _id: { $in: items.map((f) => f.agentId) } }).select('name'),
    ]);
    const leadById = new Map(leads.map((l) => [l.id, l]));
    const agentName = new Map(agents.map((a) => [a.id, a.name]));
    return items.map((f) => {
      const lead = leadById.get(f.leadId.toString());
      return followUpView(
        f,
        lead
          ? {
              id: lead.id,
              name: lead.name,
              phoneE164: lead.phoneE164 ?? null,
              status: lead.status,
              doNotCall: lead.doNotCall,
            }
          : null,
        agentName.get(f.agentId.toString()) ?? null,
        now,
      );
    });
  }

  async function list(query: ListFollowUpsQuery, actor: Actor) {
    const now = new Date();
    const filter: Record<string, unknown> = { status: 'pending' };
    if (actor.role === 'agent') filter.agentId = new Types.ObjectId(actor.userId);
    else if (query.agentId) filter.agentId = new Types.ObjectId(query.agentId);
    if (query.leadId) {
      // A lead the caller can't see has no follow-ups for them (no existence leak).
      const visible = await Lead.exists({
        _id: query.leadId,
        isDeleted: false,
        ...leadFilterFor(actor),
      });
      if (!visible) {
        return {
          data: [],
          pagination: { total: 0, page: query.page, limit: query.limit, totalPages: 0 },
        };
      }
      filter.leadId = new Types.ObjectId(query.leadId);
    }
    if (query.when === 'overdue') filter.dueAt = { $lt: now };
    if (query.when === 'upcoming') filter.dueAt = { $gte: now };
    if (query.when === 'today') {
      const ctx = getTenantContext();
      const tenant = ctx ? await Tenant.findById(ctx.tenantId).select('timezone') : null;
      filter.dueAt = { $lte: endOfDayIn(tenant?.timezone ?? 'Asia/Kolkata', now) };
    }

    const [total, items] = await Promise.all([
      FollowUp.countDocuments(filter),
      FollowUp.find(filter)
        .sort({ dueAt: 1, _id: 1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit),
    ]);
    return {
      data: await viewMany(items),
      pagination: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  /** Done or cancel (agents: their own follow-ups only; admins: any). */
  async function update(id: string, input: UpdateFollowUpBody, actor: Actor) {
    const followUp = await assertTenantResource(
      FollowUp,
      id,
      actor.role === 'agent' ? { agentId: new Types.ObjectId(actor.userId) } : {},
    );
    if (followUp.status !== 'pending') {
      throw new AppError(400, 'INVALID_REQUEST', 'This follow-up is already closed');
    }
    const now = new Date();
    followUp.status = input.action === 'done' ? 'done' : 'cancelled';
    followUp.completedAt = now;
    await followUp.save();
    await Lead.updateOne(
      { _id: followUp.leadId },
      {
        $set: {
          nextFollowUpAt: null,
          ...(input.action === 'done'
            ? { lastActivityAt: now, 'flags.stale': false, 'flags.staleAt': null }
            : {}),
        },
      },
    );
    leadsChanged([followUp.leadId]);
    await Activity.create({
      leadId: followUp.leadId,
      actorId: actor.userId,
      type: 'follow_up_done',
      payload: {
        followUpId: followUp._id,
        outcome: input.action === 'done' ? 'done' : 'cancelled',
        ...(input.note ? { note: input.note } : {}),
      },
    });
    return viewMany([followUp]).then((views) => views[0]);
  }

  return { schedule, list, update };
}

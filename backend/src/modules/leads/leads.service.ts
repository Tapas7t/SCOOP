// Leads (PRD §4.5, §4.8, §5, §7). Runs inside the caller's tenant context.
// Agents only ever touch leads assigned to them: every lookup goes through findVisible(), which
// answers 404 for another agent's lead exactly as for another tenant's (PRD §5 rule 4).
// Each change writes its activity in the same call that updates the lead's denormalised fields.
import { Types } from 'mongoose';
import { getTenantContext } from '../../db/tenantContext.js';
import { inTransaction, isDuplicateKeyError } from '../../db/transaction.js';
import { AppError } from '../../utils/AppError.js';
import { assertTenantResource } from '../../utils/assertTenantResource.js';
import { rangeBounds } from '../../utils/dateRange.js';
import { normalisePhoneField } from '../../utils/phone.js';
import { addWorkingHours, workingMsBetween } from '../../utils/workingHours.js';
import type { AuthContext } from '../auth/auth.service.js';
import { announceAssignments } from '../../realtime/announce.js';
import { leadsChanged } from '../../realtime/hub.js';
import {
  CLEARED_ON_ASSIGN,
  distributeLeads,
  noEligibleAgent,
} from '../distribution/distribution.service.js';
import { FollowUp } from '../followUps/followUp.model.js';
import { cancelPendingFollowUps, moveFollowUps } from '../followUps/followUps.service.js';
import { dealValueOf, rulesOf } from '../settings/rules.js';
import { lockTeam } from '../tenants/teamLock.js';
import { addLeadUsage } from '../demo/demoPolicy.js';
import { Tenant } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import { Activity, type ActivityDocument } from './activity.model.js';
import { Lead, type LeadDocument } from './lead.model.js';
import {
  CONTACTED_FILTER,
  closedOwnerIs,
  firstContactOwnerIs,
  leadsAssignedInRange,
  legacyQualifiedLeadIds,
  qualifiedFilter,
} from '../reports/populations.js';
import {
  isReopen,
  NOTE_EDIT_MINUTES,
  notePreview,
  withinNoteEditWindow,
  OPEN_STATUSES,
  RECENT_NOTE_HOURS,
  transitionError,
} from './lead.rules.js';
import type {
  EditNoteBody,
  AssignLeadsBody,
  ChangeStatusBody,
  CreateLeadBody,
  ListActivitiesQuery,
  ListLeadsQuery,
  LogActivityBody,
  UpdateLeadBody,
} from './leads.schemas.js';

export type Actor = Pick<AuthContext, 'userId' | 'role'>;
interface PersonRef {
  id: string;
  name: string;
}

// Leads with no date sort after those that have one, in either direction (see list()).
export const SORTS = {
  newest: { createdAt: -1, _id: -1 },
  oldest: { createdAt: 1, _id: 1 },
  followUp: { _noFollowUp: 1, nextFollowUpAt: 1, createdAt: -1 },
  followUpLatest: { _noFollowUp: 1, nextFollowUpAt: -1, createdAt: -1 },
  recentActivity: { lastActivityAt: -1, createdAt: -1 },
  leastRecentActivity: { _noActivity: 1, lastActivityAt: 1, createdAt: 1 },
  name: { name: 1, _id: 1 },
  nameDesc: { name: -1, _id: -1 },
  // Leads without a note sort last (null is the lowest value in a descending sort).
  latestNote: { 'lastNote.at': -1, _id: -1 },
} as const;
const NEEDS_NULL_FLAGS = new Set(['followUp', 'followUpLatest', 'leastRecentActivity']);

/** The lead's note preview, written with the activity that holds the full note. */
function noteOf(note: string, actor: Actor, at: Date) {
  return { text: notePreview(note), by: new Types.ObjectId(actor.userId), at };
}

/** Any activity resets the stale clock (PRD SLA-2); first contact ends "overdue" (SLA-1). */
const CLEAR_STALE = { 'flags.stale': false, 'flags.staleAt': null } as const;
const CLEAR_OVERDUE = { 'flags.overdue': false, 'flags.overdueAt': null } as const;

/** Filter value for "not recorded" (no source / no lost reason), used by report drill-downs. */
export const NO_VALUE = '(none)';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function fieldError(field: string, message: string): AppError {
  return new AppError(400, 'VALIDATION_ERROR', 'Validation failed', { [field]: [message] });
}

async function currentTenant() {
  const ctx = getTenantContext();
  if (ctx === undefined) throw new Error('leads service must run inside runWithTenant()');
  return Tenant.findById(ctx.tenantId).orFail();
}

/** Agents see only their own leads; admins see every lead of the business. */
function ownership(actor: Actor): Record<string, unknown> {
  return actor.role === 'agent' ? { assignedTo: new Types.ObjectId(actor.userId) } : {};
}

function findVisible(id: string, actor: Actor): Promise<LeadDocument> {
  return assertTenantResource(Lead, id, { isDeleted: false, ...ownership(actor) });
}

/** id → name for the given users (in this tenant). */
async function namesOf(ids: (Types.ObjectId | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is Types.ObjectId => id != null).map(String))];
  if (unique.length === 0) return new Map();
  const users = await User.find({ _id: { $in: unique } }).select('name');
  return new Map(users.map((u) => [u.id, u.name]));
}

function ref(id: Types.ObjectId | null | undefined, names: Map<string, string>): PersonRef | null {
  if (id == null) return null;
  const key = id.toString();
  return { id: key, name: names.get(key) ?? 'Former user' };
}

export function leadView(lead: LeadDocument, names: Map<string, string>) {
  return {
    id: lead.id,
    name: lead.name,
    phoneE164: lead.phoneE164 ?? null,
    email: lead.email ?? null,
    city: lead.city ?? null,
    source: lead.source ?? null,
    extra: Object.fromEntries(lead.extra),
    status: lead.status,
    lostReason: lead.lostReason ?? null,
    wonValue: lead.wonValue ?? null,
    assignedTo: lead.assignedTo?.toString() ?? null,
    assignee: ref(lead.assignedTo, names),
    assignedAt: lead.assignedAt ?? null,
    firstContactAt: lead.firstContactAt ?? null,
    lastActivityAt: lead.lastActivityAt ?? null,
    nextFollowUpAt: lead.nextFollowUpAt ?? null,
    closedAt: lead.closedAt ?? null,
    flags: {
      overdue: lead.flags?.overdue ?? false,
      stale: lead.flags?.stale ?? false,
      needsAssignment: lead.flags?.needsAssignment ?? false,
    },
    doNotCall: lead.doNotCall,
    lastNote: lead.lastNote
      ? { text: lead.lastNote.text, by: ref(lead.lastNote.by, names), at: lead.lastNote.at }
      : null,
    createdAt: lead.createdAt,
    updatedAt: lead.updatedAt,
  };
}
export type LeadView = ReturnType<typeof leadView>;

function asObjectId(value: unknown): Types.ObjectId | null {
  if (value instanceof Types.ObjectId) return value;
  if (typeof value === 'string' && /^[0-9a-fA-F]{24}$/.test(value)) {
    return new Types.ObjectId(value);
  }
  return null;
}

function activityView(activity: ActivityDocument, names: Map<string, string>) {
  const payload = (activity.payload ?? {}) as Record<string, unknown>;
  return {
    id: activity.id,
    type: activity.type,
    payload,
    actor: ref(activity.actorId, names),
    // Agents named in the payload (assignments), resolved for display.
    fromUser: ref(asObjectId(payload.from), names),
    toUser: ref(asObjectId(payload.to ?? payload.assignedTo), names),
    // Set when the note on this entry was deleted (the text itself is gone).
    noteDeletedBy: ref(asObjectId(payload.noteDeletedBy), names),
    createdAt: activity.createdAt,
  };
}

async function viewOne(lead: LeadDocument): Promise<LeadView> {
  return leadView(lead, await namesOf([lead.assignedTo, lead.lastNote?.by]));
}

/** An active agent of this business, or a 400 on `field`. */
async function activeAgent(id: string, field: string) {
  const agent = await User.findOne({ _id: id, role: 'agent', status: 'active' });
  if (!agent) throw fieldError(field, 'Choose an active agent');
  return agent;
}

/**
 * Inside the assignment's transaction: lock the team (teamLock.ts) and check again that the
 * agent is still active, so a deactivation running at the same moment can't leave them
 * holding the leads. Either the deactivation commits first and this fails, or this commits
 * first and the deactivation (retried) hands these leads over too.
 */
async function claimActiveAgent(id: Types.ObjectId, field: string): Promise<void> {
  await lockTeam();
  if (!(await User.exists({ _id: id, role: 'agent', status: 'active' }))) {
    throw fieldError(field, 'Choose an active agent');
  }
}

/** 409 DUPLICATE_LEAD if another live lead has this phone or email. */
async function assertNotDuplicate(
  phone: string | null,
  email: string | null,
  actor: Actor,
  excludeId?: Types.ObjectId,
): Promise<void> {
  const or: Record<string, string>[] = [];
  if (phone) or.push({ phoneE164: phone });
  if (email) or.push({ email });
  if (or.length === 0) return;
  const existing = await Lead.findOne({
    isDeleted: false,
    $or: or,
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  }).select('_id assignedTo');
  if (!existing) return;
  // The id is shared only with someone allowed to open that lead (PRD §7).
  const visible = actor.role === 'admin' || existing.assignedTo?.equals(actor.userId) === true;
  throw new AppError(
    409,
    'DUPLICATE_LEAD',
    'A lead with this phone number or email already exists',
    undefined,
    visible ? { existingLeadId: existing.id } : undefined,
  );
}

/**
 * Runs a write that may break the unique phone / email indexes (lead.model). When it does (a
 * concurrent request got there first), answers the same 409 DUPLICATE_LEAD as the check above.
 */
async function guardDuplicate<T>(
  write: () => Promise<T>,
  phone: string | null,
  email: string | null,
  actor: Actor,
  excludeId?: Types.ObjectId,
): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    await assertNotDuplicate(phone, email, actor, excludeId);
    throw new AppError(
      409,
      'DUPLICATE_LEAD',
      'A lead with this phone number or email already exists',
    );
  }
}

export type LeadsService = ReturnType<typeof createLeadsService>;

/** The Leads-list filters as a MongoDB filter (shared by the list and the CSV export). */
export async function leadListFilter(
  query: Omit<ListLeadsQuery, 'page' | 'limit' | 'sort'>,
  actor: Actor,
): Promise<Record<string, unknown>> {
  const filter: Record<string, unknown> = { isDeleted: false };
  if (actor.role === 'agent') {
    filter.assignedTo = new Types.ObjectId(actor.userId);
  } else if (query.assignedTo !== undefined) {
    filter.assignedTo =
      query.assignedTo === 'unassigned' ? null : new Types.ObjectId(query.assignedTo);
  }
  if (query.status?.length) filter.status = { $in: query.status };
  if (query.source) filter.source = query.source === NO_VALUE ? null : query.source;
  if (query.lostReason) {
    filter.lostReason = query.lostReason === NO_VALUE ? null : query.lostReason;
  }
  for (const flag of query.flags ?? []) filter[`flags.${flag}`] = true;
  if (query.recentNote) {
    filter['lastNote.at'] = { $gte: new Date(Date.now() - RECENT_NOTE_HOURS * 3_600_000) };
  }
  if (query.followUpDueBefore) {
    filter.nextFollowUpAt = { $ne: null, $lte: new Date(query.followUpDueBefore) };
    filter.status ??= { $in: [...OPEN_STATUSES] };
  }
  const and = (filter.$and ??= []) as Record<string, unknown>[];
  const owner = (value: string) => (value === 'unassigned' ? null : new Types.ObjectId(value));
  let bounds: { $gte?: Date; $lte?: Date } | undefined;
  if (query.from || query.to) {
    const tenant = await currentTenant();
    bounds = rangeBounds(tenant.timezone, query.from, query.to);
  }
  if (actor.role === 'admin') {
    if (query.firstContactOwner) and.push(firstContactOwnerIs(owner(query.firstContactOwner)));
    if (query.closedOwner) and.push(closedOwnerIs(owner(query.closedOwner)));
    if (query.firstContactBy) filter.firstContactBy = new Types.ObjectId(query.firstContactBy);
    if (query.assignedInRange) {
      const ids = await leadsAssignedInRange(
        new Types.ObjectId(query.assignedInRange),
        bounds ?? {},
      );
      and.push({ _id: { $in: ids } });
    }
  }
  if (query.sla) filter.firstContactSlaMet = query.sla === 'met';
  // With assignedInRange the dates select the assignment events, not a field of the lead.
  if (bounds && !(actor.role === 'admin' && query.assignedInRange)) {
    filter[query.dateField] = bounds;
  }
  if (query.reached) {
    // Same definitions as the dashboard funnel (reports/populations.ts).
    if (query.reached === 'contacted') {
      and.push(CONTACTED_FILTER);
    } else {
      // Older Lost-after-Qualified leads are found in their history, bounded by the creation
      // range start (as the dashboard); never an unbounded scan.
      const since = query.dateField === 'createdAt' ? bounds?.$gte : undefined;
      and.push(qualifiedFilter(await legacyQualifiedLeadIds(since)));
    }
  }
  if (query.search) {
    const digits = query.search.replace(/[\s()+.-]/g, '');
    if (/^\d{3,}$/.test(digits)) {
      filter.phoneE164 = new RegExp(escapeRegex(digits));
    } else {
      const pattern = new RegExp(escapeRegex(query.search), 'i');
      and.push({ $or: [{ name: pattern }, { email: pattern }, { city: pattern }] });
    }
  }
  if (and.length === 0) delete filter.$and; // MongoDB refuses an empty $and
  return filter;
}

/**
 * The first contact, once, inside the caller's transaction: who made it (firstContactBy), whose
 * lead it was (firstContactOwner), and that owner's response time and first-contact SLA, all
 * from the assignment in force right now and the business's current working hours. Stored, so
 * later reassignments or settings changes never rewrite them. The update is guarded on the
 * owner and assignment read here, so a reassignment racing it makes the transaction retry.
 * `wasNew`: the lead was New before this contact (only New leads have a first-contact SLA,
 * as in the rules job).
 */
async function recordFirstContact(
  lead: LeadDocument,
  actorId: Types.ObjectId,
  now: Date,
  wasNew: boolean,
): Promise<void> {
  const current = await Lead.findOne({ _id: lead._id, firstContactAt: null })
    .select('assignedTo assignedAt createdAt doNotCall')
    .lean();
  if (!current) return;
  const owner = current.assignedTo ?? null;
  // Same start as the rules job (slaRules.ts): the assignment, or creation for older leads.
  const assignedAt = owner ? (current.assignedAt ?? current.createdAt) : null;
  let responseMs: number | null = null;
  let slaDueAt: Date | null = null;
  let slaMet: boolean | null = null;
  if (assignedAt) {
    const tenant = await currentTenant();
    const rules = rulesOf(tenant.settings);
    responseMs = workingMsBetween(assignedAt, now, rules.workingHours, tenant.timezone);
    if (wasNew && !current.doNotCall) {
      slaDueAt = addWorkingHours(
        assignedAt,
        rules.firstContactHours,
        rules.workingHours,
        tenant.timezone,
      );
      slaMet = now <= slaDueAt;
    }
  }
  const set = {
    firstContactAt: now,
    firstContactBy: actorId,
    firstContactOwner: owner,
    firstContactAssignedAt: assignedAt,
    firstContactResponseMs: responseMs,
    firstContactSlaDueAt: slaDueAt,
    firstContactSlaMet: slaMet,
  };
  const first = await Lead.updateOne(
    {
      _id: lead._id,
      firstContactAt: null,
      assignedTo: owner,
      assignedAt: current.assignedAt ?? null,
    },
    { $set: set },
  );
  if (first.modifiedCount !== 1) {
    // Only reachable without transactions (development on a standalone server).
    throw new AppError(409, 'CONFLICT', 'The lead changed while you were editing. Reload it.');
  }
  lead.set(set);
}

export function createLeadsService() {
  async function list(query: ListLeadsQuery, actor: Actor) {
    const filter = await leadListFilter(query, actor);
    const skip = (query.page - 1) * query.limit;
    const pageOf = async (): Promise<LeadDocument[]> => {
      if (!NEEDS_NULL_FLAGS.has(query.sort)) {
        return Lead.find(filter).sort(SORTS[query.sort]).skip(skip).limit(query.limit);
      }
      // MongoDB sorts null before any date; flag the missing ones so they go last instead.
      const raw = await Lead.aggregate<Record<string, unknown>>([
        { $match: filter },
        {
          $addFields: {
            _noFollowUp: { $eq: [{ $ifNull: ['$nextFollowUpAt', null] }, null] },
            _noActivity: { $eq: [{ $ifNull: ['$lastActivityAt', null] }, null] },
          },
        },
        { $sort: SORTS[query.sort] },
        { $skip: skip },
        { $limit: query.limit },
        { $project: { _noFollowUp: 0, _noActivity: 0 } },
      ]);
      return raw.map((doc) => Lead.hydrate(doc));
    };
    const [total, leads] = await Promise.all([Lead.countDocuments(filter), pageOf()]);
    const names = await namesOf(leads.flatMap((l) => [l.assignedTo, l.lastNote?.by]));
    return {
      data: leads.map((lead) => leadView(lead, names)),
      pagination: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async function create(input: CreateLeadBody, actor: Actor): Promise<LeadView> {
    const tenant = await currentTenant();
    const phone = normalisePhoneField(input.phone, tenant.country, 'phone');
    const email = input.email ?? null;
    if (!phone && !email) throw fieldError('phone', 'Enter a phone number or an email');

    let assignedTo: Types.ObjectId | null = null;
    if (actor.role === 'agent') {
      assignedTo = new Types.ObjectId(actor.userId);
    } else if (input.assignedTo) {
      assignedTo = (await activeAgent(input.assignedTo, 'assignedTo'))._id;
    }

    await assertNotDuplicate(phone, email, actor);
    const now = new Date();
    // The lead, its "created" entry and the usage count land together, or not at all.
    const lead = await guardDuplicate(
      () =>
        inTransaction(async () => {
          // Also an agent creating their own lead: they may be deactivated this very moment.
          if (assignedTo) await claimActiveAgent(assignedTo, 'assignedTo');
          const [created] = await Lead.create([
            {
              name: input.name,
              phoneE164: phone,
              email,
              city: input.city ?? null,
              source: input.source ?? null,
              extra: input.extra ?? {},
              doNotCall: input.doNotCall ?? false,
              assignedTo,
              assignedAt: assignedTo ? now : null,
              createdBy: actor.userId,
            },
          ]);
          if (!created) throw new Error('Lead.create returned nothing');
          await Activity.create([
            {
              leadId: created._id,
              actorId: actor.userId,
              type: 'created',
              payload: { source: created.source ?? null, assignedTo },
            },
          ]);
          // Refuses (and rolls back) when a demo business is full (C8).
          await addLeadUsage(tenant._id, 1);
          return created;
        }),
      phone,
      email,
      actor,
    );
    if (assignedTo && actor.role === 'admin') {
      await announceAssignments([{ agentId: assignedTo, leadIds: [lead._id] }]);
    } else {
      leadsChanged([lead._id]);
    }
    return viewOne(lead);
  }

  async function get(id: string, actor: Actor): Promise<LeadView> {
    return viewOne(await findVisible(id, actor));
  }

  /** Edits contact details (PRD: agents may edit their own leads). */
  async function update(id: string, input: UpdateLeadBody, actor: Actor): Promise<LeadView> {
    const lead = await findVisible(id, actor);
    const changed: string[] = [];
    // The stored values to write. Applied with one atomic update inside the transaction (never
    // lead.save()), so a retried attempt writes them again; the in-memory lead is only used for
    // the checks below.
    const set: Record<string, unknown> = {};

    if (input.phone !== undefined) {
      const tenant = await currentTenant();
      const phone = normalisePhoneField(input.phone, tenant.country, 'phone');
      if (phone !== (lead.phoneE164 ?? null)) {
        lead.phoneE164 = phone;
        set.phoneE164 = phone;
        changed.push('phone');
      }
    }
    if (input.email !== undefined && input.email !== (lead.email ?? null)) {
      lead.email = input.email;
      set.email = input.email;
      changed.push('email');
    }
    if (!lead.phoneE164 && !lead.email)
      throw fieldError('phone', 'Keep a phone number or an email');
    if (changed.length > 0) {
      await assertNotDuplicate(
        changed.includes('phone') ? (lead.phoneE164 ?? null) : null,
        changed.includes('email') ? (lead.email ?? null) : null,
        actor,
        lead._id,
      );
    }

    for (const key of ['name', 'city', 'source', 'doNotCall'] as const) {
      const value = input[key];
      if (value !== undefined && value !== (lead[key] ?? null)) {
        lead.set(key, value);
        set[key] = value;
        changed.push(key);
      }
    }
    if (input.extra !== undefined) {
      lead.extra = new Map(Object.entries(input.extra));
      set.extra = input.extra;
      changed.push('extra');
    }

    if (changed.length === 0) return viewOne(lead);
    const saved = await guardDuplicate(
      () =>
        inTransaction(async () => {
          const stored = await Lead.findOneAndUpdate(
            { _id: lead._id, isDeleted: false },
            { $set: set },
            { returnDocument: 'after', runValidators: true },
          );
          if (!stored) {
            throw new AppError(
              409,
              'CONFLICT',
              'The lead changed while you were editing. Reload it.',
            );
          }
          await Activity.create([
            {
              leadId: lead._id,
              actorId: actor.userId,
              type: changed.includes('doNotCall') && changed.length === 1 ? 'flagged' : 'edited',
              // Field names only: the values are on the lead itself.
              payload: {
                fields: changed,
                ...(changed.includes('doNotCall') ? { doNotCall: stored.doNotCall } : {}),
              },
            },
          ]);
          return stored;
        }),
      changed.includes('phone') ? (lead.phoneE164 ?? null) : null,
      changed.includes('email') ? (lead.email ?? null) : null,
      actor,
      lead._id,
    );
    leadsChanged([lead._id]);
    return viewOne(saved);
  }

  /** Soft delete (admin). */
  async function remove(id: string, actor: Actor): Promise<{ id: string; deleted: true }> {
    const lead = await findVisible(id, actor);
    lead.isDeleted = true;
    lead.deletedAt = new Date();
    await lead.save();
    await Activity.create({ leadId: lead._id, actorId: actor.userId, type: 'deleted' });
    await cancelPendingFollowUps([lead._id]);
    await Tenant.updateOne(
      { _id: lead.tenantId, 'usage.leads': { $gt: 0 } },
      { $inc: { 'usage.leads': -1 } },
    );
    leadsChanged([lead._id]);
    return { id: lead.id, deleted: true };
  }

  async function changeStatus(id: string, input: ChangeStatusBody, actor: Actor) {
    const lead = await findVisible(id, actor);
    const from = lead.status;
    const to = input.status;
    const problem = transitionError(from, to, actor.role);
    if (problem) throw new AppError(400, 'INVALID_STATUS_TRANSITION', problem);

    let lostReason: string | null = null;
    if (to === 'lost') {
      if (!input.lostReason) {
        throw new AppError(400, 'LOST_REASON_REQUIRED', 'Choose why the lead was lost');
      }
      const tenant = await currentTenant();
      const reasons = tenant.settings?.lostReasons ?? [];
      lostReason = reasons.find((r) => r.toLowerCase() === input.lostReason?.toLowerCase()) ?? null;
      if (lostReason === null) {
        throw fieldError('lostReason', "Must be one of the business's lost reasons");
      }
    }
    // SET-6: with amounts switched off, Won asks for none (and stores none).
    let wonValue: number | null = null;
    if (to === 'won') {
      const dealValue = dealValueOf(await currentTenant());
      if (dealValue.enabled) {
        if (input.wonValue === undefined) {
          throw new AppError(
            400,
            'WON_VALUE_REQUIRED',
            `Enter the ${dealValue.label.toLowerCase()}`,
          );
        }
        wonValue = input.wonValue;
      }
    }

    const now = new Date();
    const actorId = new Types.ObjectId(actor.userId);
    const closing = to === 'won' || to === 'lost';
    // The status, its history entry, the first-contact credit and the cancelled follow-ups
    // land together. The owner is part of the match, so a reassignment racing this change
    // answers 409 instead of crediting the result to the wrong agent.
    const updated = await inTransaction(async () => {
      const changedLead = await Lead.findOneAndUpdate(
        {
          _id: lead._id,
          status: from,
          isDeleted: false,
          assignedTo: lead.assignedTo ?? null,
        },
        {
          $set: {
            status: to,
            lostReason,
            wonValue,
            closedAt: closing ? now : null,
            closedBy: closing ? actorId : null,
            closedOwner: closing ? (lead.assignedTo ?? null) : null,
            lastActivityAt: now,
            ...CLEAR_STALE,
            ...(to === 'new' ? {} : CLEAR_OVERDUE),
            ...(input.note ? { lastNote: noteOf(input.note, actor, now) } : {}),
          },
        },
        { returnDocument: 'after' },
      );
      if (!changedLead) {
        throw new AppError(409, 'CONFLICT', 'The lead changed while you were editing. Reload it.');
      }
      if (to === 'contacted') await recordFirstContact(changedLead, actorId, now, from === 'new');
      if (to === 'qualified') {
        await Lead.updateOne(
          { _id: lead._id, reachedQualifiedAt: null },
          { $set: { reachedQualifiedAt: now } },
        );
      }
      if (closing) {
        await cancelPendingFollowUps([lead._id]);
        changedLead.nextFollowUpAt = null;
      }
      await Activity.create([
        {
          leadId: lead._id,
          actorId: actor.userId,
          type: 'status_changed',
          payload: {
            from,
            to,
            ...(lostReason ? { lostReason } : {}),
            ...(wonValue !== null ? { wonValue } : {}),
            ...(input.note ? { note: input.note } : {}),
            ...(isReopen(from, to) ? { reopened: true } : {}),
          },
        },
      ]);
      return changedLead;
    });
    leadsChanged([lead._id]);
    return viewOne(updated);
  }

  /**
   * Logs a call / WhatsApp outcome or a note. The first logged contact sets firstContactAt and
   * moves a New lead to Contacted (WORK-5), with its own status_changed activity.
   */
  async function logActivity(id: string, input: LogActivityBody, actor: Actor) {
    const lead = await findVisible(id, actor);
    const now = new Date();
    const isContact = input.type !== 'note';
    const actorId = new Types.ObjectId(actor.userId);

    // The entry, the lead's dates, the first-contact credit and the automatic move to
    // Contacted (with its own entry) land together.
    const activity = await inTransaction(async () => {
      await Lead.updateOne(
        { _id: lead._id },
        {
          $set: {
            lastActivityAt: now,
            ...CLEAR_STALE,
            ...(isContact ? CLEAR_OVERDUE : {}),
            ...(input.note ? { lastNote: noteOf(input.note, actor, now) } : {}),
          },
        },
      );
      if (isContact) await recordFirstContact(lead, actorId, now, lead.status === 'new');
      const [entry] = await Activity.create([
        {
          leadId: lead._id,
          actorId: actor.userId,
          type: input.type,
          payload:
            input.type === 'note'
              ? { note: input.note }
              : { outcome: input.outcome, ...(input.note ? { note: input.note } : {}) },
        },
      ]);
      if (!entry) throw new Error('Activity.create returned nothing');

      if (isContact) {
        const moved = await Lead.updateOne(
          { _id: lead._id, status: 'new' },
          { $set: { status: 'contacted' } },
        );
        if (moved.modifiedCount === 1) {
          await Activity.create([
            {
              leadId: lead._id,
              actorId: actor.userId,
              type: 'status_changed',
              payload: { from: 'new', to: 'contacted', automatic: true },
            },
          ]);
        }
      }
      return entry;
    });

    leadsChanged([lead._id]);
    const fresh = await Lead.findById(lead._id).orFail();
    const names = await namesOf([new Types.ObjectId(actor.userId), fresh.assignedTo]);
    return { activity: activityView(activity, names), lead: leadView(fresh, names) };
  }

  /** Newest first, cursor-paginated by activity id. */
  async function listActivities(id: string, query: ListActivitiesQuery, actor: Actor) {
    const lead = await findVisible(id, actor);
    const activities = await Activity.find({
      leadId: lead._id,
      ...(query.cursor ? { _id: { $lt: new Types.ObjectId(query.cursor) } } : {}),
    })
      .sort({ _id: -1 })
      .limit(query.limit + 1);
    const page = activities.slice(0, query.limit);
    const people = page.flatMap((a) => {
      const payload = (a.payload ?? {}) as Record<string, unknown>;
      return [
        a.actorId,
        asObjectId(payload.from),
        asObjectId(payload.to ?? payload.assignedTo),
        asObjectId(payload.noteDeletedBy),
      ];
    });
    const names = await namesOf(people);
    return {
      data: page.map((a) => activityView(a, names)),
      pagination: {
        limit: query.limit,
        nextCursor: activities.length > query.limit ? (page.at(-1)?.id ?? null) : null,
      },
    };
  }

  /**
   * Bulk assign / reassign (admin): to one agent (leads they already have are skipped), or
   * "auto" round-robin across eligible agents (409 NO_ELIGIBLE_AGENT when there is none).
   */
  async function assign(input: AssignLeadsBody, actor: Actor) {
    const ids = [...new Set(input.leadIds)];
    // Oldest first, so round-robin hands leads out in a predictable order. Read inside the
    // transaction, so the "from" agent in the history is the owner the move replaced.
    const findLeads = () =>
      Lead.find({ _id: { $in: ids }, isDeleted: false })
        .select('_id assignedTo')
        .sort({ _id: 1 });
    if (input.agentId === 'auto') {
      const { leads, result } = await inTransaction(async () => {
        const found = await findLeads();
        return {
          leads: found,
          result: await distributeLeads(found, { actorId: actor.userId, reason: 'manual' }),
        };
      });
      if (result.assigned + result.unchanged === 0 && leads.length > 0) throw noEligibleAgent();
      return {
        agent: null,
        perAgent: result.perAgent,
        assigned: result.assigned,
        unchanged: result.unchanged,
        // Leads no agent had room for: left where they were.
        leftover: result.leftover.length,
        notFound: ids.length - leads.length,
      };
    }
    const agent = await activeAgent(input.agentId, 'agentId');
    const now = new Date();
    const { leads, toMove } = await inTransaction(async () => {
      await claimActiveAgent(agent._id, 'agentId');
      const found = await findLeads();
      const moving = found.filter((lead) => lead.assignedTo?.equals(agent._id) !== true);
      if (moving.length > 0) {
        await Lead.updateMany(
          { _id: { $in: moving.map((l) => l._id) } },
          { $set: { assignedTo: agent._id, assignedAt: now, ...CLEARED_ON_ASSIGN } },
        );
        await moveFollowUps(
          moving.map((l) => l._id),
          agent._id,
        );
        await Activity.insertMany(
          moving.map((lead) => ({
            leadId: lead._id,
            actorId: actor.userId,
            type: lead.assignedTo ? 'reassigned' : 'assigned',
            payload: { from: lead.assignedTo ?? null, to: agent._id, reason: 'manual' },
          })),
        );
      }
      return { leads: found, toMove: moving };
    });
    if (toMove.length > 0) {
      await announceAssignments([{ agentId: agent._id, leadIds: toMove.map((l) => l._id) }]);
    }
    return {
      agent: { id: agent.id, name: agent.name },
      perAgent: [{ agentId: agent.id, name: agent.name, count: leads.length }],
      assigned: toMove.length,
      unchanged: leads.length - toMove.length,
      leftover: 0,
      notFound: ids.length - leads.length,
    };
  }

  /**
   * PRD §8 privacy: erase a lead's personal data on request (admin). The contact fields are
   * removed for good; the lead and its history stay (status, dates, who did what) so the
   * reports still add up, but notes and edit details that could quote the person are cleared.
   * The lead is marked do-not-call so nobody contacts the erased person again.
   */
  async function erase(id: string, actor: Actor): Promise<LeadView> {
    const lead = await findVisible(id, actor);
    lead.name = 'Erased lead';
    lead.phoneE164 = null;
    lead.email = null;
    lead.city = null;
    lead.set('extra', new Map());
    lead.doNotCall = true;
    lead.lastNote = null;
    await lead.save();
    // The one exception to append-only history (the model refuses updates): clear what the
    // entries say, keep that they happened. Raw collection, so the tenant filter is explicit.
    await Activity.collection.updateMany(
      { tenantId: lead.tenantId, leadId: lead._id },
      { $set: { payload: {} } },
    );
    await FollowUp.updateMany({ leadId: lead._id }, { $set: { note: null } });
    await Activity.create({ leadId: lead._id, actorId: actor.userId, type: 'edited', payload: {} });
    leadsChanged([lead._id]);
    return viewOne(lead);
  }

  /** The entry holding a note on a lead the actor can open, or 404. */
  async function findNote(id: string, activityId: string, actor: Actor) {
    const lead = await findVisible(id, actor);
    const activity = await Activity.findOne({ _id: activityId, leadId: lead._id });
    const payload = (activity?.payload ?? {}) as Record<string, unknown>;
    if (!activity || typeof payload.note !== 'string' || payload.note === '') {
      throw new AppError(404, 'NOT_FOUND', 'Note not found');
    }
    const own = activity.actorId?.equals(actor.userId) === true;
    return { lead, activity, own, recent: withinNoteEditWindow(activity.createdAt) };
  }

  /** After a note changes, the lead's preview shows its newest remaining note (or none). */
  async function refreshLastNote(lead: LeadDocument) {
    const latest = await Activity.findOne({
      leadId: lead._id,
      'payload.note': { $type: 'string', $ne: '' },
    }).sort({ _id: -1 });
    const note = (latest?.payload as Record<string, unknown> | undefined)?.note;
    await Lead.updateOne(
      { _id: lead._id },
      {
        $set: {
          lastNote:
            latest && typeof note === 'string'
              ? { text: notePreview(note), by: latest.actorId, at: latest.createdAt }
              : null,
        },
      },
      { timestamps: false },
    );
  }

  async function noteResult(lead: LeadDocument, activityId: Types.ObjectId) {
    const activity = await Activity.findById(activityId).orFail();
    const fresh = await Lead.findById(lead._id).orFail();
    const payload = (activity.payload ?? {}) as Record<string, unknown>;
    const names = await namesOf([
      activity.actorId,
      asObjectId(payload.noteDeletedBy),
      fresh.assignedTo,
      fresh.lastNote?.by,
    ]);
    leadsChanged([lead._id]);
    return { activity: activityView(activity, names), lead: leadView(fresh, names) };
  }

  const LOCKED = `You can change your own note only in the first ${String(NOTE_EDIT_MINUTES)} minutes`;

  /** The author fixes their note in the first 15 minutes. Marked as edited in the history. */
  async function editNote(id: string, activityId: string, input: EditNoteBody, actor: Actor) {
    const { lead, activity, own, recent } = await findNote(id, activityId, actor);
    if (!own || !recent) throw new AppError(403, 'NOTE_LOCKED', LOCKED);
    // Raw collection: the model refuses updates (append-only). Tenant filter is explicit.
    await Activity.collection.updateOne(
      { _id: activity._id, tenantId: lead.tenantId },
      { $set: { 'payload.note': input.note, 'payload.noteEditedAt': new Date() } },
    );
    await refreshLastNote(lead);
    return noteResult(lead, activity._id);
  }

  /**
   * The author deletes their note in the first 15 minutes; an admin deletes any note at any time
   * (for example personal or inappropriate text). The text is removed for good; the entry stays
   * and says who deleted the note and when.
   */
  async function deleteNote(id: string, activityId: string, actor: Actor) {
    const { lead, activity, own, recent } = await findNote(id, activityId, actor);
    if (actor.role !== 'admin' && !(own && recent)) {
      throw new AppError(403, 'NOTE_LOCKED', LOCKED);
    }
    await Activity.collection.updateOne(
      { _id: activity._id, tenantId: lead.tenantId },
      {
        $unset: { 'payload.note': '', 'payload.noteEditedAt': '' },
        $set: {
          'payload.noteDeletedBy': new Types.ObjectId(actor.userId),
          'payload.noteDeletedAt': new Date(),
        },
      },
    );
    await refreshLastNote(lead);
    return noteResult(lead, activity._id);
  }

  return {
    list,
    create,
    get,
    update,
    remove,
    erase,
    changeStatus,
    logActivity,
    listActivities,
    editNote,
    deleteNote,
    assign,
  };
}

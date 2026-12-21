// Team management (PRD TEAM-1..TEAM-4). Runs inside the caller's tenant context; every change
// is audit-logged (ACT-3).
import { Types } from 'mongoose';
import { getTenantContext, withoutTenantScope } from '../../db/tenantContext.js';
import { inTransaction } from '../../db/transaction.js';
import { disconnectUser } from '../../realtime/hub.js';
import { AppError } from '../../utils/AppError.js';
import { assertTenantResource } from '../../utils/assertTenantResource.js';
import { normalisePhoneField } from '../../utils/phone.js';
import { recordUserAudit } from '../audit/audit.service.js';
import type { AuthContext, AuthService } from '../auth/auth.service.js';
import { Invite } from '../auth/invite.model.js';
import { Session } from '../auth/session.model.js';
import { distributeLeads } from '../distribution/distribution.service.js';
import { moveFollowUps } from '../followUps/followUps.service.js';
import { Activity } from '../leads/activity.model.js';
import { Lead } from '../leads/lead.model.js';
import { OPEN_STATUSES } from '../leads/lead.rules.js';
import { lockTeam } from '../tenants/teamLock.js';
import { Tenant } from '../tenants/tenant.model.js';
import { notifyAdmins } from '../notifications/notifications.service.js';
import { User, type UserDocument } from '../users/user.model.js';
import { hashPassword } from '../auth/password.js';
import type {
  CreateMemberBody,
  DeactivateBody,
  InviteBody,
  ListTeamQuery,
  UpdateMeBody,
  UpdateMemberBody,
} from './team.schemas.js';

export interface TeamMember {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: string;
  status: string;
  availability: string;
  leadCap: number | null;
  openLeads: number;
  /** Created with a temporary password and hasn't set their own yet (TEAM-6). */
  mustChangePassword: boolean;
  createdAt: Date;
}

const phoneTaken = () =>
  new AppError(409, 'CONFLICT', 'This phone number is already used by another account', {
    phone: ['This phone number is already used by another account'],
  });
const emailTaken = () =>
  new AppError(409, 'CONFLICT', 'A user with this email already exists', {
    email: ['A user with this email already exists'],
  });

/** Saves, turning a duplicate phone (unique across Scoop) into a 409 on the phone field. */
async function savePhoneChecked(user: UserDocument): Promise<void> {
  try {
    await user.save();
  } catch (error) {
    if (isDuplicateKey(error)) throw phoneTaken();
    throw error;
  }
}

const lastAdmin = () =>
  new AppError(
    403,
    'CANNOT_SELF_DEMOTE',
    'This is the last admin of the business. Make someone else an admin first.',
  );

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isDuplicateKey(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000
  );
}

async function currentTenant() {
  const ctx = getTenantContext();
  if (ctx === undefined) throw new Error('team service must run inside runWithTenant()');
  return Tenant.findById(ctx.tenantId).orFail();
}

/** Open leads per user, for the team table. */
async function openLeadCounts(userIds: Types.ObjectId[]): Promise<Map<string, number>> {
  if (userIds.length === 0) return new Map();
  const rows = await Lead.aggregate<{ _id: Types.ObjectId; count: number }>([
    {
      $match: {
        assignedTo: { $in: userIds },
        status: { $in: [...OPEN_STATUSES] },
        isDeleted: false,
      },
    },
    { $group: { _id: '$assignedTo', count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [row._id.toString(), row.count]));
}

function memberView(user: UserDocument, openLeads: number): TeamMember {
  return {
    id: user.id,
    name: user.name,
    email: user.email ?? null,
    phone: user.phone ?? null,
    role: user.role,
    status: user.status,
    availability: user.availability,
    leadCap: user.leadCap ?? null,
    openLeads,
    mustChangePassword: user.mustChangePassword,
    createdAt: user.createdAt,
  };
}

/**
 * Writes the user's pending changes with one atomic update (not user.save(), whose dirty state
 * a retried transaction would lose), turning a duplicate phone into a 409.
 */
async function writeChangesChecked(user: UserDocument): Promise<void> {
  try {
    await User.updateOne({ _id: user._id }, user.$getChanges(), { runValidators: true });
  } catch (error) {
    if (isDuplicateKey(error)) throw phoneTaken();
    throw error;
  }
}

/**
 * The last-admin rule, race-safe: inside the transaction, lock the team (teamLock.ts) and count
 * again from the database. Two admins demoting or deactivating each other at the same moment
 * are serialised, and the second one sees that it would leave nobody.
 */
async function assertNotLastAdminLocked(userId: Types.ObjectId): Promise<void> {
  await lockTeam();
  const fresh = await User.findById(userId).orFail();
  if (await isLastActiveAdmin(fresh)) throw lastAdmin();
}

/** Would `user` stop being an active admin leave the business with none? */
async function isLastActiveAdmin(user: UserDocument): Promise<boolean> {
  if (user.role !== 'admin' || user.status !== 'active') return false;
  const others = await User.countDocuments({
    _id: { $ne: user._id },
    role: 'admin',
    status: 'active',
  });
  return others === 0;
}

export type TeamService = ReturnType<typeof createTeamService>;

export function createTeamService(deps: { auth: AuthService }) {
  async function list(query: ListTeamQuery) {
    const filter: Record<string, unknown> = {};
    if (query.role) filter.role = query.role;
    if (query.status) filter.status = query.status;
    if (query.search) {
      const pattern = new RegExp(escapeRegex(query.search), 'i');
      filter.$or = [{ name: pattern }, { email: pattern }];
    }
    const [total, users] = await Promise.all([
      User.countDocuments(filter),
      User.find(filter)
        .sort({ status: 1, role: 1, name: 1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit),
    ]);
    const counts = await openLeadCounts(users.map((u) => u._id));
    return {
      data: users.map((u) => memberView(u, counts.get(u.id) ?? 0)),
      pagination: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async function get(id: string): Promise<TeamMember> {
    const user = await assertTenantResource(User, id);
    const counts = await openLeadCounts([user._id]);
    return memberView(user, counts.get(user.id) ?? 0);
  }

  /** What this member did most recently (newest first), with the lead each entry is about. */
  async function recentActivity(id: string, limit: number) {
    const user = await assertTenantResource(User, id);
    const activities = await Activity.find({ actorId: user._id })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit);
    const leads = await Lead.find({ _id: { $in: activities.map((a) => a.leadId) } }).select(
      'name isDeleted',
    );
    const leadById = new Map(leads.map((l) => [l.id, l]));
    return activities.map((a) => {
      const lead = leadById.get(a.leadId.toString());
      return {
        id: a.id,
        type: a.type,
        payload: (a.payload ?? {}) as Record<string, unknown>,
        // Deleted leads keep their name in the history but can't be opened.
        lead: lead ? { id: lead.id, name: lead.name, deleted: lead.isDeleted } : null,
        createdAt: a.createdAt,
      };
    });
  }

  /**
   * Invites a new admin or agent. Inviting someone who is already invited to this business
   * resends their invite. Emails are unique across Scoop (one user, one business).
   */
  async function invite(input: InviteBody, actor: AuthContext, ip: string | null) {
    const tenant = await currentTenant();
    const existing = await withoutTenantScope('team invite: check email is free', () =>
      User.findOne({ email: input.email }),
    );
    if (existing && !(existing.tenantId.equals(tenant._id) && existing.status === 'invited')) {
      throw new AppError(409, 'CONFLICT', 'A user with this email already exists');
    }

    let user: UserDocument;
    let resent = false;
    if (existing) {
      user = await User.findById(existing._id).orFail();
      user.name = input.name;
      user.role = input.role;
      await user.save();
      resent = true;
    } else {
      try {
        user = await User.create({
          name: input.name,
          email: input.email,
          role: input.role,
          status: 'invited',
        });
      } catch (error) {
        if (isDuplicateKey(error)) {
          throw new AppError(409, 'CONFLICT', 'A user with this email already exists');
        }
        throw error;
      }
    }

    const { emailSent } = await deps.auth.sendInvite({
      user,
      tenantName: tenant.name,
      invitedBy: new Types.ObjectId(actor.userId),
    });
    await recordUserAudit({
      actorId: actor.userId,
      action: resent ? 'user.invite_resend' : 'user.invite',
      target: { type: 'user', id: user._id },
      meta: { role: user.role, inviteEmailSent: emailSent },
      ip,
    });
    return { member: memberView(user, 0), inviteEmailSent: emailSent, resent };
  }

  async function update(
    id: string,
    input: UpdateMemberBody,
    actor: AuthContext,
    ip: string | null,
  ) {
    const user = await assertTenantResource(User, id);
    const changed: string[] = [];
    let demotesAdmin = false;

    if (input.role !== undefined && input.role !== user.role) {
      // Fast answer here; the binding check runs again under the team lock below.
      if (input.role !== 'admin' && (await isLastActiveAdmin(user))) throw lastAdmin();
      demotesAdmin = user.role === 'admin' && input.role !== 'admin';
      user.role = input.role;
      changed.push('role');
    }
    if (input.name !== undefined && input.name !== user.name) {
      user.name = input.name;
      changed.push('name');
    }
    if (input.phone !== undefined) {
      const tenant = await currentTenant();
      const phone = normalisePhoneField(input.phone, tenant.country, 'phone');
      if (phone !== (user.phone ?? null)) {
        user.phone = phone;
        changed.push('phone');
      }
    }
    if (input.leadCap !== undefined && input.leadCap !== (user.leadCap ?? null)) {
      user.leadCap = input.leadCap;
      changed.push('leadCap');
    }
    if (input.availability !== undefined && input.availability !== user.availability) {
      user.availability = input.availability;
      changed.push('availability');
    }

    if (changed.length > 0) {
      if (demotesAdmin) {
        await inTransaction(async () => {
          await assertNotLastAdminLocked(user._id);
          await writeChangesChecked(user);
        });
      } else {
        await savePhoneChecked(user);
      }
      // A new role must not ride on an old refresh token.
      if (changed.includes('role')) {
        await Session.deleteMany({ userId: user._id });
        disconnectUser(user.id);
      }
      await recordUserAudit({
        actorId: actor.userId,
        action: 'user.update',
        target: { type: 'user', id: user._id },
        meta: { fields: changed, ...(changed.includes('role') ? { role: user.role } : {}) },
        ip,
      });
    }
    const counts = await openLeadCounts([user._id]);
    return memberView(user, counts.get(user.id) ?? 0);
  }

  /**
   * Deactivates a user and hands their open leads over: to one named agent, or (for now,
   * until distribution rules exist) back to the pool, unassigned and flagged needsAssignment.
   */
  async function deactivate(
    id: string,
    input: DeactivateBody,
    actor: AuthContext,
    ip: string | null,
  ) {
    const user = await assertTenantResource(User, id);
    if (user.status === 'deactivated') {
      throw new AppError(400, 'INVALID_REQUEST', 'This user is already deactivated');
    }
    if (await isLastActiveAdmin(user)) throw lastAdmin();

    let toAgent: UserDocument | null = null;
    if (input.handover !== 'redistribute') {
      toAgent = await User.findOne({ _id: input.handover, role: 'agent', status: 'active' });
      if (!toAgent || toAgent._id.equals(user._id)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed', {
          handover: ['Choose an active agent other than the one being deactivated'],
        });
      }
    }

    // The deactivation, the handover of their open leads and its history land together: no
    // deactivated agent left holding leads, no lead moved without its entry.
    const { leadIds, leftover } = await inTransaction(async () => {
      // Under the team lock, re-check what was checked above: still not the last admin, and the
      // chosen agent still active (both could have changed since). Then read their open leads,
      // so an assignment that committed first is handed over too (teamLock.ts).
      await assertNotLastAdminLocked(user._id);
      if (toAgent && !(await User.exists({ _id: toAgent._id, role: 'agent', status: 'active' }))) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed', {
          handover: ['Choose an active agent other than the one being deactivated'],
        });
      }
      const openLeads = await Lead.find({
        assignedTo: user._id,
        status: { $in: [...OPEN_STATUSES] },
        isDeleted: false,
      })
        .select('_id assignedTo')
        .sort({ _id: 1 });
      const leadIds = openLeads.map((lead) => lead._id);
      const now = new Date();

      // Deactivate first, so round-robin (below, in this same transaction) can't pick the user
      // being removed. An atomic update, not user.save(): a retried attempt writes it again.
      const deactivated = await User.updateOne(
        { _id: user._id, status: { $ne: 'deactivated' } },
        { $set: { status: 'deactivated', availability: 'away' } },
      );
      if (deactivated.modifiedCount !== 1) {
        throw new AppError(400, 'INVALID_REQUEST', 'This user is already deactivated');
      }

      let leftover = 0;
      if (leadIds.length > 0 && !toAgent) {
        // PRD DIST-1: round-robin across eligible agents; the rest stay unassigned and flagged,
        // and the admins are told (DIST-5).
        const result = await distributeLeads(openLeads, {
          actorId: actor.userId,
          reason: 'user_deactivated',
          flagLeftovers: true,
        });
        leftover = result.leftover.length;
        if (leftover > 0) {
          await Activity.insertMany(
            result.leftover.map((leadId) => ({
              leadId,
              actorId: actor.userId,
              type: 'unassigned',
              payload: { from: user._id, reason: 'user_deactivated' },
            })),
          );
        }
      } else if (leadIds.length > 0 && toAgent) {
        await Lead.updateMany(
          { _id: { $in: leadIds }, assignedTo: user._id },
          {
            $set: {
              assignedTo: toAgent._id,
              assignedAt: now,
              'flags.needsAssignment': false,
              lastActivityAt: now,
            },
          },
        );
        await moveFollowUps(leadIds, toAgent._id);
        await Activity.insertMany(
          leadIds.map((leadId) => ({
            leadId,
            actorId: actor.userId,
            type: 'reassigned',
            payload: { from: user._id, to: toAgent._id, reason: 'user_deactivated' },
          })),
        );
      }
      return { leadIds, leftover };
    });
    if (leftover > 0) {
      await notifyAdmins({
        type: 'no_eligible_agent',
        title: `${String(leftover)} lead${leftover === 1 ? '' : 's'} need an agent`,
        body: `${user.name} was deactivated and no agent could take ${leftover === 1 ? 'this lead' : 'these leads'}. Assign them on the Leads page.`,
      });
    }
    await Promise.all([
      Session.deleteMany({ userId: user._id }),
      Invite.deleteMany({ userId: user._id }),
    ]);
    disconnectUser(user.id);

    await recordUserAudit({
      actorId: actor.userId,
      action: 'user.deactivate',
      target: { type: 'user', id: user._id },
      meta: {
        handover: toAgent ? 'agent' : 'redistribute',
        ...(toAgent ? { toAgentId: toAgent._id } : {}),
        leadsMoved: leadIds.length,
        leftUnassigned: leftover,
      },
      ip,
    });

    return {
      member: memberView(await User.findById(user._id).orFail(), 0),
      leadsMoved: leadIds.length,
      leftUnassigned: leftover,
      handover: toAgent
        ? { type: 'agent' as const, agentId: toAgent.id }
        : { type: 'redistribute' as const },
    };
  }

  async function setOwnAvailability(actor: AuthContext, availability: 'available' | 'away') {
    const user = await User.findById(actor.userId).orFail();
    if (user.availability !== availability) {
      user.availability = availability;
      await user.save();
    }
    return { availability: user.availability };
  }

  /** The signed-in person's own name and phone (PRD TEAM-5). Audited with field names only. */
  async function updateOwnProfile(actor: AuthContext, input: UpdateMeBody, ip: string | null) {
    const user = await User.findOne({ _id: actor.userId, status: 'active' });
    if (!user) throw new AppError(404, 'NOT_FOUND', 'Resource not found');
    const changed: string[] = [];
    if (input.name !== undefined && input.name !== user.name) {
      user.name = input.name;
      changed.push('name');
    }
    if (input.phone !== undefined) {
      const tenant = await currentTenant();
      const phone = normalisePhoneField(input.phone, tenant.country, 'phone');
      if (phone !== (user.phone ?? null)) {
        user.phone = phone;
        changed.push('phone');
      }
    }
    if (changed.length > 0) {
      await savePhoneChecked(user);
      await recordUserAudit({
        actorId: actor.userId,
        action: 'user.profile_update',
        target: { type: 'user', id: user._id },
        meta: { fields: changed },
        ip,
      });
    }
    return { name: user.name, phone: user.phone ?? null };
  }

  /**
   * TEAM-6: creates an active member with a temporary password the admin hands over. They log
   * in with their phone (or email) and must set their own password first. Phone and email are
   * each unique across Scoop.
   */
  async function createWithPassword(
    input: CreateMemberBody,
    actor: AuthContext,
    ip: string | null,
  ) {
    const tenant = await currentTenant();
    const phone = normalisePhoneField(input.phone, tenant.country, 'phone');
    if (phone === null) throw phoneTaken(); // unreachable: the schema requires a phone
    const email = input.email ?? null;
    const [phoneUsed, emailUsed] = await withoutTenantScope(
      'team create member: check phone and email are free',
      () =>
        Promise.all([
          User.exists({ phone }),
          email ? User.exists({ email }) : Promise.resolve(null),
        ]),
    );
    if (phoneUsed) throw phoneTaken();
    if (emailUsed) throw emailTaken();

    let user: UserDocument;
    try {
      user = await User.create({
        name: input.name,
        phone,
        email,
        role: input.role,
        status: 'active',
        passwordHash: await hashPassword(input.temporaryPassword),
        mustChangePassword: true,
      });
    } catch (error) {
      if (isDuplicateKey(error)) {
        const keys = (error as { keyPattern?: Record<string, unknown> }).keyPattern ?? {};
        throw 'email' in keys ? emailTaken() : phoneTaken();
      }
      throw error;
    }
    await recordUserAudit({
      actorId: actor.userId,
      action: 'user.create_with_password',
      target: { type: 'user', id: user._id },
      meta: { role: user.role, hasEmail: email !== null },
      ip,
    });
    return memberView(user, 0);
  }

  return {
    list,
    get,
    recentActivity,
    invite,
    createWithPassword,
    update,
    deactivate,
    setOwnAvailability,
    updateOwnProfile,
  };
}

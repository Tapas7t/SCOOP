// Response-time and stale-lead rules (PRD SLA-1..SLA-5). Runs every 5 minutes.
//
// Per business, in its own tenant context:
//   - Overdue: a New lead with no first contact within `firstContactHours` WORKING hours of its
//     assignment (SLA-1, SLA-4).
//   - Stale: an open lead with no activity (or new assignment) for `staleDays` days (SLA-2).
//   - Flags clear by themselves once the condition no longer holds (activity also clears them at
//     once in the services). Do-not-call leads are never flagged.
//   - Auto-reassign (SLA-3, off by default): a flagged lead still untouched `afterHours` working
//     hours later moves to the next eligible agent by round-robin, with a "rule" activity.
//
// Safe to overlap (two cron ticks, two servers): a business is locked while it is evaluated, and
// each flag is claimed with a conditional update, so the agent and admins hear about a flag once.
import type { Types } from 'mongoose';
import { runWithTenant, withoutTenantScope } from '../db/tenantContext.js';
import { leadsChanged } from '../realtime/hub.js';
import { distributeLeads } from '../modules/distribution/distribution.service.js';
import { Activity } from '../modules/leads/activity.model.js';
import { Lead } from '../modules/leads/lead.model.js';
import { OPEN_STATUSES } from '../modules/leads/lead.rules.js';
import { notifyAdmins, notifyUsers } from '../modules/notifications/notifications.service.js';
import { type RuleSettings, rulesOf } from '../modules/settings/rules.js';
import { Tenant } from '../modules/tenants/tenant.model.js';
import { User } from '../modules/users/user.model.js';
import { logger } from '../utils/logger.js';
import { addWorkingHours } from '../utils/workingHours.js';

const DAY_MS = 86_400_000;
/** A run that dies keeps the business locked at most this long. */
const LOCK_MS = 4 * 60_000;

export interface RulesSummary {
  tenants: number;
  /** Businesses skipped because another run was evaluating them. */
  skipped: number;
  overdue: number;
  stale: number;
  cleared: number;
  reassigned: number;
}

type Flag = 'overdue' | 'stale';

interface LeadRow {
  _id: Types.ObjectId;
  name: string;
  status: string;
  assignedTo: Types.ObjectId | null;
  assignedAt: Date | null;
  createdAt: Date;
  firstContactAt: Date | null;
  lastActivityAt: Date | null;
  doNotCall: boolean;
  flags?: {
    overdue?: boolean;
    stale?: boolean;
    overdueAt?: Date | null;
    staleAt?: Date | null;
  } | null;
}

function emptySummary(): RulesSummary {
  return { tenants: 0, skipped: 0, overdue: 0, stale: 0, cleared: 0, reassigned: 0 };
}

/** When the lead was last touched: activity, or a new assignment, or its creation. */
function lastTouch(lead: LeadRow): number {
  return Math.max(
    lead.lastActivityAt?.getTime() ?? 0,
    lead.assignedAt?.getTime() ?? 0,
    lead.createdAt.getTime(),
  );
}

/** Which flags the lead should carry now. */
export function flagsDue(
  lead: LeadRow,
  rules: RuleSettings,
  timeZone: string,
  now: Date,
): Record<Flag, boolean> {
  const open = (OPEN_STATUSES as readonly string[]).includes(lead.status);
  if (!open || lead.assignedTo === null || lead.doNotCall) return { overdue: false, stale: false };
  const assignedAt = lead.assignedAt ?? lead.createdAt;
  const overdue =
    lead.status === 'new' &&
    lead.firstContactAt === null &&
    addWorkingHours(assignedAt, rules.firstContactHours, rules.workingHours, timeZone) <= now;
  const stale = now.getTime() - lastTouch(lead) >= rules.staleDays * DAY_MS;
  return { overdue, stale };
}

const FLAG_TEXT: Record<Flag, (rules: RuleSettings) => string> = {
  overdue: (r) =>
    `Not contacted within ${String(r.firstContactHours)} working hour${r.firstContactHours === 1 ? '' : 's'} of assignment.`,
  stale: (r) => `No activity for ${String(r.staleDays)} day${r.staleDays === 1 ? '' : 's'}.`,
};

async function raiseFlag(lead: LeadRow, flag: Flag, rules: RuleSettings, now: Date) {
  // Claim: only the run that flips the flag announces it (no repeats, safe under overlap).
  const claimed = await Lead.updateOne(
    { _id: lead._id, [`flags.${flag}`]: { $ne: true } },
    { $set: { [`flags.${flag}`]: true, [`flags.${flag}At`]: now } },
  );
  if (claimed.modifiedCount !== 1) return false;
  await Activity.create({
    leadId: lead._id,
    actorId: null,
    type: 'flagged',
    payload: { flag, rule: true },
  });
  const notification = {
    type: flag === 'overdue' ? ('lead_overdue' as const) : ('lead_stale' as const),
    title: `${flag === 'overdue' ? 'Overdue' : 'Stale'}: ${lead.name}`,
    body: FLAG_TEXT[flag](rules),
    leadId: lead._id,
  };
  const agent = lead.assignedTo
    ? await User.findOne({ _id: lead.assignedTo, status: 'active', role: 'agent' }).select('_id')
    : null;
  if (agent) await notifyUsers([agent._id], notification);
  await notifyAdmins(notification);
  return true;
}

async function clearFlag(leadId: Types.ObjectId, flag: Flag) {
  const result = await Lead.updateOne(
    { _id: leadId, [`flags.${flag}`]: true },
    { $set: { [`flags.${flag}`]: false, [`flags.${flag}At`]: null } },
  );
  return result.modifiedCount === 1;
}

/** Flagged leads still untouched `afterHours` working hours later go to the next agent. */
async function reassignWaiting(rules: RuleSettings, timeZone: string, now: Date) {
  if (!rules.autoReassign.enabled) return 0;
  const flagged = await Lead.find({
    isDeleted: false,
    status: { $in: [...OPEN_STATUSES] },
    assignedTo: { $ne: null },
    doNotCall: false,
    $or: [{ 'flags.overdue': true }, { 'flags.stale': true }],
  })
    .select('_id name assignedTo flags')
    .sort({ _id: 1 })
    .lean();
  const due = flagged.flatMap((lead) => {
    const since = [lead.flags?.overdueAt, lead.flags?.staleAt]
      .filter((d): d is Date => d instanceof Date)
      .sort((a, b) => a.getTime() - b.getTime())[0];
    if (since === undefined) return [];
    const moveAt = addWorkingHours(
      since,
      rules.autoReassign.afterHours,
      rules.workingHours,
      timeZone,
    );
    if (moveAt > now) return [];
    const rule: Flag = lead.flags?.overdue ? 'overdue' : 'stale';
    return [{ _id: lead._id, assignedTo: lead.assignedTo, name: lead.name, meta: { rule } }];
  });
  if (due.length === 0) return 0;

  const result = await distributeLeads(due, {
    actorId: null,
    reason: 'rule',
    avoidCurrent: true,
  });
  if (result.assigned === 0) return 0;
  // Tell each new owner which lead came to them and why.
  const moved = await Lead.find({ _id: { $in: due.map((d) => d._id) } })
    .select('_id name assignedTo')
    .lean();
  const before = new Map(due.map((d) => [d._id.toString(), d]));
  for (const lead of moved) {
    const old = before.get(lead._id.toString());
    if (!old || !lead.assignedTo || old.assignedTo?.equals(lead.assignedTo)) continue;
    await notifyUsers([lead.assignedTo], {
      type: 'lead_assigned',
      title: `New lead: ${lead.name}`,
      body: `Moved to you because it was ${old.meta.rule} with the previous agent.`,
      leadId: lead._id,
    });
  }
  return result.assigned;
}

async function evaluateTenant(tenantId: string, now: Date, summary: RulesSummary) {
  const lock = await Tenant.findOneAndUpdate(
    {
      _id: tenantId,
      status: 'active',
      $or: [{ rulesLockedUntil: null }, { rulesLockedUntil: { $lte: now } }],
    },
    { $set: { rulesLockedUntil: new Date(now.getTime() + LOCK_MS) } },
    { returnDocument: 'after' },
  );
  if (!lock) {
    summary.skipped += 1;
    return;
  }
  summary.tenants += 1;
  const changed: Types.ObjectId[] = [];
  try {
    const rules = rulesOf(lock.settings);
    const timeZone = lock.timezone;

    // Every open lead with an agent, plus anything still flagged (closed, unassigned, DNC...).
    const cursor = Lead.find({
      isDeleted: false,
      $or: [
        { status: { $in: [...OPEN_STATUSES] }, assignedTo: { $ne: null } },
        { 'flags.overdue': true },
        { 'flags.stale': true },
      ],
    })
      .select(
        'name status assignedTo assignedAt createdAt firstContactAt lastActivityAt doNotCall flags',
      )
      .lean<LeadRow[]>()
      .cursor();

    for await (const lead of cursor as AsyncIterable<LeadRow>) {
      const due = flagsDue(lead, rules, timeZone, now);
      for (const flag of ['overdue', 'stale'] as const) {
        const has = lead.flags?.[flag] === true;
        if (due[flag] && !has && (await raiseFlag(lead, flag, rules, now))) {
          summary[flag] += 1;
          changed.push(lead._id);
        } else if (!due[flag] && has && (await clearFlag(lead._id, flag))) {
          summary.cleared += 1;
          changed.push(lead._id);
        }
      }
    }
    // Deleted leads keep no flags either.
    const deleted = await Lead.updateMany(
      { isDeleted: true, $or: [{ 'flags.overdue': true }, { 'flags.stale': true }] },
      {
        $set: {
          'flags.overdue': false,
          'flags.overdueAt': null,
          'flags.stale': false,
          'flags.staleAt': null,
        },
      },
    );
    summary.cleared += deleted.modifiedCount;

    summary.reassigned += await reassignWaiting(rules, timeZone, now);
    if (changed.length > 0) leadsChanged(changed);
  } finally {
    await Tenant.updateOne({ _id: tenantId }, { $set: { rulesLockedUntil: null } });
  }
}

/** One pass over every active business. Returns what changed (for logs and the dev script). */
export async function runSlaRules(now: Date = new Date()): Promise<RulesSummary> {
  const tenants = await withoutTenantScope('sla-cron', () =>
    Tenant.find({ status: 'active' }).select('_id').lean(),
  );
  const summary = emptySummary();
  for (const tenant of tenants) {
    const tenantId = tenant._id.toString();
    try {
      await runWithTenant({ tenantId, userId: null, role: 'system' }, () =>
        evaluateTenant(tenantId, now, summary),
      );
    } catch (error) {
      // One business failing must not stop the others.
      logger.error('Rules failed for a business', {
        tenantId,
        errorName: error instanceof Error ? error.name : typeof error,
      });
    }
  }
  return summary;
}

/** For node-cron: the number of changes, so the scheduler logs busy runs only. */
export async function runSlaRulesJob(): Promise<number> {
  const s = await runSlaRules();
  const changes = s.overdue + s.stale + s.cleared + s.reassigned;
  if (changes > 0) logger.info('Rules applied', { ...s });
  return changes;
}

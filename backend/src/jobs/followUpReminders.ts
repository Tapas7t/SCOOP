// Follow-up "due" notifications (PRD FUP-3, in-app part). Runs every minute from node-cron.
// The scan is cross-tenant (one indexed query); each tenant's work then runs in its own
// tenant context (PRD §5 rule 6). remindedAt is claimed atomically, so a follow-up is
// announced once even if two runs overlap or two servers run the job.
import { Types } from 'mongoose';
import { runWithTenant, withoutTenantScope } from '../db/tenantContext.js';
import { FollowUp } from '../modules/followUps/followUp.model.js';
import { Lead } from '../modules/leads/lead.model.js';
import { emitToUser } from '../realtime/hub.js';
import { notifyUsers } from '../modules/notifications/notifications.service.js';
import { Tenant } from '../modules/tenants/tenant.model.js';
import { User } from '../modules/users/user.model.js';

const BATCH = 500;

export async function sendDueFollowUpReminders(now: Date = new Date()): Promise<number> {
  const due = await withoutTenantScope('follow-up reminder scan', () =>
    FollowUp.find({ status: 'pending', remindedAt: null, dueAt: { $lte: now } })
      .select('_id tenantId')
      .sort({ dueAt: 1 })
      .limit(BATCH)
      .lean(),
  );
  if (due.length === 0) return 0;

  const byTenant = new Map<string, Types.ObjectId[]>();
  for (const f of due) {
    const key = f.tenantId.toString();
    byTenant.set(key, [...(byTenant.get(key) ?? []), f._id]);
  }

  const active = await Tenant.find({ _id: { $in: [...byTenant.keys()] }, status: 'active' })
    .select('_id')
    .lean();
  const activeIds = new Set(active.map((t) => t._id.toString()));

  let sent = 0;
  for (const [tenantId, ids] of byTenant) {
    if (!activeIds.has(tenantId)) continue; // suspended: try again once it is active
    sent += await runWithTenant({ tenantId, userId: null, role: 'system' }, async () => {
      let count = 0;
      for (const id of ids) {
        // Claim it first: only one run notifies.
        const followUp = await FollowUp.findOneAndUpdate(
          { _id: id, status: 'pending', remindedAt: null },
          { $set: { remindedAt: now } },
          { returnDocument: 'after' },
        );
        if (!followUp) continue;
        const [lead, agent] = await Promise.all([
          Lead.findOne({ _id: followUp.leadId, isDeleted: false }).select('name'),
          User.findOne({ _id: followUp.agentId, status: 'active' }).select('_id'),
        ]);
        if (!lead || !agent) continue;
        await notifyUsers([agent._id], {
          type: 'follow_up_due',
          title: `Follow up with ${lead.name}`,
          body: followUp.note ?? null,
          leadId: lead._id,
          followUpId: followUp._id,
        });
        emitToUser(agent.id, 'followup:due', {
          followUpId: followUp.id,
          leadId: lead.id,
          title: `Follow up with ${lead.name}`,
        });
        count += 1;
      }
      return count;
    });
  }
  return sent;
}

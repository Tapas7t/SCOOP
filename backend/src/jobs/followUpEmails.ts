// Follow-up email reminders (PRD FUP-3, email part): 15 minutes before a follow-up is due, to
// its agent, unless they turned these emails off. Runs every minute. emailRemindedAt is claimed
// atomically, so each follow-up is emailed once even if runs overlap or two servers run the job;
// rescheduling clears it.
//
// Catch-up (C10): on a free host the API sleeps when idle and the job doesn't run. A follow-up
// that became due while it slept, at most EMAIL_CATCH_UP_MS ago, still gets its email (worded
// "was due") on the first run after waking. Older ones are skipped as stale; the in-app
// reminder and the daily digest still list them. A follow-up that is done, cancelled, moved,
// or whose lead closed or agent left is never emailed (same checks as before).
import { Types } from 'mongoose';
import { runWithTenant, withoutTenantScope } from '../db/tenantContext.js';
import { FollowUp } from '../modules/followUps/followUp.model.js';
import { Lead } from '../modules/leads/lead.model.js';
import { OPEN_STATUSES } from '../modules/leads/lead.rules.js';
import { Tenant } from '../modules/tenants/tenant.model.js';
import { User } from '../modules/users/user.model.js';
import { followUpReminderEmail } from '../services/emailTemplates.js';
import type { Mailer } from '../services/mailer.js';
import { logger } from '../utils/logger.js';

export const REMINDER_LEAD_MS = 15 * 60_000;
export const EMAIL_CATCH_UP_MS = 2 * 3_600_000;
const BATCH = 500;

export interface EmailJobDeps {
  mailer: Mailer;
  clientUrl: string;
}

export async function sendFollowUpEmails(deps: EmailJobDeps, now: Date = new Date()) {
  const soon = new Date(now.getTime() + REMINDER_LEAD_MS);
  const oldest = new Date(now.getTime() - EMAIL_CATCH_UP_MS);
  const due = await withoutTenantScope('follow-up email scan', () =>
    FollowUp.find({ status: 'pending', emailRemindedAt: null, dueAt: { $gt: oldest, $lte: soon } })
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
  const tenants = await Tenant.find({ _id: { $in: [...byTenant.keys()] }, status: 'active' })
    .select('_id timezone')
    .lean();

  let sent = 0;
  for (const tenant of tenants) {
    const tenantId = tenant._id.toString();
    const ids = byTenant.get(tenantId) ?? [];
    sent += await runWithTenant({ tenantId, userId: null, role: 'system' }, async () => {
      let count = 0;
      for (const id of ids) {
        // The claim re-checks the window: the follow-up may have been moved since the scan.
        const followUp = await FollowUp.findOneAndUpdate(
          { _id: id, status: 'pending', emailRemindedAt: null, dueAt: { $gt: oldest, $lte: soon } },
          { $set: { emailRemindedAt: now } },
          { returnDocument: 'after' },
        );
        if (!followUp) continue;
        const [lead, agent] = await Promise.all([
          Lead.findOne({
            _id: followUp.leadId,
            isDeleted: false,
            status: { $in: [...OPEN_STATUSES] },
          }).select('name'),
          User.findOne({ _id: followUp.agentId, status: 'active' }).select('name email emailPrefs'),
        ]);
        if (!lead || !agent?.email || agent.emailPrefs?.followUpReminders === false) continue;
        try {
          await deps.mailer.send(
            followUpReminderEmail({
              to: agent.email,
              agentName: agent.name,
              leadName: lead.name,
              dueAt: followUp.dueAt,
              timeZone: tenant.timezone,
              note: followUp.note ?? null,
              link: `${deps.clientUrl}/agent/leads/${lead.id}`,
              overdue: followUp.dueAt.getTime() <= now.getTime(),
            }),
          );
          count += 1;
        } catch (error) {
          // Not retried: a late reminder is worse than none. Ids only in logs (PRD §8).
          logger.error('Follow-up reminder email failed', {
            followUpId: followUp.id,
            errorName: error instanceof Error ? error.name : typeof error,
          });
        }
      }
      return count;
    });
  }
  return sent;
}

// Daily 9:00 summary per agent (PRD FUP-4), in each business's own time zone: today's follow-ups
// and what is overdue (late follow-ups, leads flagged Overdue or Stale). Runs every 5 minutes;
// the first run at or after 9:00 local time claims the day for the business (digestSentFor), so
// it is sent once a day even with overlapping runs or several servers. Agents with nothing to do
// get no email, and agents can turn it off in their profile.
import { runWithTenant, withoutTenantScope } from '../db/tenantContext.js';
import { FollowUp } from '../modules/followUps/followUp.model.js';
import { Lead } from '../modules/leads/lead.model.js';
import { Tenant } from '../modules/tenants/tenant.model.js';
import { User } from '../modules/users/user.model.js';
import { dailyDigestEmail, type DigestItem } from '../services/emailTemplates.js';
import { logger } from '../utils/logger.js';
import { dateKeyIn, endOfDayIn, startOfDayIn, zoneOffsetMinutes } from '../utils/timezone.js';
import type { EmailJobDeps } from './followUpEmails.js';

export const DIGEST_MINUTE = 9 * 60;
const LIST_LIMIT = 50;

function localMinuteOfDay(timeZone: string, at: Date): number {
  const local = new Date(at.getTime() + zoneOffsetMinutes(timeZone, at) * 60_000);
  return local.getUTCHours() * 60 + local.getUTCMinutes();
}

function time(at: Date, timeZone: string, withDay: boolean): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    ...(withDay ? { weekday: 'short', day: 'numeric', month: 'short' } : {}),
    hour: 'numeric',
    minute: '2-digit',
  }).format(at);
}

async function digestForTenant(
  deps: EmailJobDeps,
  timeZone: string,
  dateKey: string,
  now: Date,
): Promise<number> {
  const dayStart = startOfDayIn(timeZone, dateKey);
  const dayEnd = endOfDayIn(timeZone, now);
  const dateLabel = new Intl.DateTimeFormat('en-IN', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(now);
  const agents = await User.find({ role: 'agent', status: 'active' }).select(
    'name email emailPrefs',
  );
  let sent = 0;
  for (const agent of agents) {
    if (agent.emailPrefs?.dailyDigest === false) continue;
    const [today, late, flagged] = await Promise.all([
      FollowUp.find({
        agentId: agent._id,
        status: 'pending',
        dueAt: { $gte: dayStart, $lte: dayEnd },
      })
        .sort({ dueAt: 1 })
        .limit(LIST_LIMIT),
      FollowUp.find({ agentId: agent._id, status: 'pending', dueAt: { $lt: dayStart } })
        .sort({ dueAt: 1 })
        .limit(LIST_LIMIT),
      Lead.find({
        assignedTo: agent._id,
        isDeleted: false,
        $or: [{ 'flags.overdue': true }, { 'flags.stale': true }],
      })
        .select('name flags')
        .limit(LIST_LIMIT),
    ]);
    if (today.length + late.length + flagged.length === 0) continue;

    const leadIds = [...today, ...late].map((f) => f.leadId);
    const names = new Map(
      (await Lead.find({ _id: { $in: leadIds }, isDeleted: false }).select('name')).map((l) => [
        l.id,
        l.name,
      ]),
    );
    const named = (leadId: { toString(): string }) => names.get(leadId.toString());
    const todayItems: DigestItem[] = today.flatMap((f) => {
      const name = named(f.leadId);
      return name ? [{ name, detail: time(f.dueAt, timeZone, false) }] : [];
    });
    const overdueItems: DigestItem[] = [
      ...late.flatMap((f) => {
        const name = named(f.leadId);
        return name ? [{ name, detail: `Follow-up was due ${time(f.dueAt, timeZone, true)}` }] : [];
      }),
      ...flagged.map((l) => ({
        name: l.name,
        detail: l.flags?.overdue ? 'Not contacted yet (Overdue)' : 'No recent activity (Stale)',
      })),
    ];
    // Members created with a temporary password may have no email (TEAM-6).
    if (todayItems.length + overdueItems.length === 0 || !agent.email) continue;
    try {
      await deps.mailer.send(
        dailyDigestEmail({
          to: agent.email,
          agentName: agent.name,
          dateLabel,
          today: todayItems,
          overdue: overdueItems,
          link: `${deps.clientUrl}/agent/follow-ups`,
        }),
      );
      sent += 1;
    } catch (error) {
      logger.error('Daily digest email failed', {
        userId: agent.id,
        errorName: error instanceof Error ? error.name : typeof error,
      });
    }
  }
  return sent;
}

export async function sendDailyDigests(deps: EmailJobDeps, now: Date = new Date()) {
  const tenants = await withoutTenantScope('daily digest scan', () =>
    Tenant.find({ status: 'active' }).select('_id timezone digestSentFor').lean(),
  );
  let sent = 0;
  for (const tenant of tenants) {
    const timeZone = tenant.timezone;
    if (localMinuteOfDay(timeZone, now) < DIGEST_MINUTE) continue;
    const dateKey = dateKeyIn(timeZone, now);
    if (tenant.digestSentFor === dateKey) continue;
    // Claim today for this business: only one run sends.
    const claimed = await Tenant.updateOne(
      { _id: tenant._id, digestSentFor: { $ne: dateKey } },
      { $set: { digestSentFor: dateKey } },
    );
    if (claimed.modifiedCount !== 1) continue;
    const tenantId = tenant._id.toString();
    sent += await runWithTenant({ tenantId, userId: null, role: 'system' }, () =>
      digestForTenant(deps, timeZone, dateKey, now),
    );
  }
  return sent;
}

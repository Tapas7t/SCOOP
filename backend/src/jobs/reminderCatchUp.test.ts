// Zero-cost deployment C10: reminders missed while the API slept. After waking, a follow-up
// that became due recently still gets its email (worded "was due"); stale ones are skipped;
// every reminder goes out once, even when runs overlap or two servers run the job.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { FollowUp } from '../modules/followUps/followUp.model.js';
import { Lead } from '../modules/leads/lead.model.js';
import { Notification } from '../modules/notifications/notification.model.js';
import type { TenantDocument } from '../modules/tenants/tenant.model.js';
import type { MailMessage } from '../services/mailer.js';
import { inTenant, makeMember, makeTenant, type TestUser } from '../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../test/memoryMongo.js';
import { EMAIL_CATCH_UP_MS, sendFollowUpEmails } from './followUpEmails.js';
import { sendDueFollowUpReminders } from './followUpReminders.js';

const MINUTE = 60_000;
let tenant: TenantDocument;
let other: TenantDocument;
let agent: TestUser;
let otherAgent: TestUser;
let phone = 9_733_000_000;
const mails: MailMessage[] = [];
const deps = {
  clientUrl: 'http://localhost:5173',
  mailer: {
    send(message: MailMessage) {
      mails.push(message);
      return Promise.resolve();
    },
  },
};

async function followUpDue(
  t: TenantDocument,
  who: TestUser,
  offsetMs: number,
  extra: Record<string, unknown> = {},
  now = new Date(),
) {
  phone += 1;
  return inTenant(t, async () => {
    const lead = await Lead.create({
      name: `Lead ${String(phone)}`,
      phoneE164: `+91${String(phone)}`,
      assignedTo: who.user._id,
      status: 'contacted',
    });
    const followUp = await FollowUp.create({
      leadId: lead._id,
      agentId: who.user._id,
      dueAt: new Date(now.getTime() + offsetMs),
      ...extra,
    });
    return { lead, followUp };
  });
}

beforeAll(async () => {
  await startMemoryMongo();
  tenant = await makeTenant('Catch Up');
  other = await makeTenant('Catch Up Other');
  agent = await makeMember(tenant, 'agent@catchup.example', 'agent');
  otherAgent = await makeMember(other, 'agent@other-catchup.example', 'agent');
});

afterAll(stopMemoryMongo);

describe('follow-up emails after the API slept (C10)', () => {
  it('sends missed recent reminders once, worded as overdue; skips stale and closed ones', async () => {
    const now = new Date();
    const recent = await followUpDue(tenant, agent, -30 * MINUTE, {}, now);
    const upcoming = await followUpDue(tenant, agent, 10 * MINUTE, {}, now);
    const stale = await followUpDue(tenant, agent, -EMAIL_CATCH_UP_MS - MINUTE, {}, now);
    const done = await followUpDue(tenant, agent, -20 * MINUTE, { status: 'done' }, now);
    const lost = await followUpDue(tenant, agent, -25 * MINUTE, {}, now);
    await inTenant(tenant, () =>
      Lead.updateOne({ _id: lost.lead._id }, { $set: { status: 'lost', lostReason: 'Price' } }),
    );
    const elsewhere = await followUpDue(other, otherAgent, -5 * MINUTE, {}, now);

    mails.length = 0;
    expect(await sendFollowUpEmails(deps, now)).toBe(3);
    expect(await sendFollowUpEmails(deps, now)).toBe(0);
    const subjects = mails.map((m) => m.subject);
    expect(subjects.filter((s) => s.includes(recent.lead.name))).toHaveLength(1);
    expect(subjects.find((s) => s.includes(recent.lead.name))).toMatch(/^Overdue: /);
    expect(mails.find((m) => m.subject.includes(recent.lead.name))?.text).toContain('was due');
    expect(subjects.find((s) => s.includes(upcoming.lead.name))).toMatch(/^Follow up with /);
    // Each business's reminder goes to its own agent only.
    const otherMail = mails.find((m) => m.subject.includes(elsewhere.lead.name));
    expect(otherMail?.to).toBe('agent@other-catchup.example');
    for (const skipped of [stale, done, lost]) {
      expect(subjects.some((s) => s.includes(skipped.lead.name))).toBe(false);
    }
    // The stale one stays unclaimed: it is not emailed later either.
    const staleAfter = await inTenant(tenant, () => FollowUp.findById(stale.followUp._id));
    expect(staleAfter?.emailRemindedAt).toBeNull();
  });

  it('overlapping runs (two servers, or start-up catch-up plus the cron tick) send once', async () => {
    const now = new Date();
    const due = await Promise.all(
      [-40, -10, 5].map((m) => followUpDue(tenant, agent, m * MINUTE, {}, now)),
    );
    mails.length = 0;
    const counts = await Promise.all(
      Array.from({ length: 4 }, () => sendFollowUpEmails(deps, now)),
    );
    expect(counts.reduce((a, b) => a + b, 0)).toBe(3);
    for (const { lead } of due) {
      expect(mails.filter((m) => m.subject.includes(lead.name))).toHaveLength(1);
    }
  });

  it('a follow-up moved out of the window between the scan and the claim is not emailed', async () => {
    const now = new Date();
    const moved = await followUpDue(tenant, agent, -15 * MINUTE, {}, now);
    const nextWeek = new Date(now.getTime() + 7 * 24 * 60 * MINUTE);
    // The agent reschedules it to next week right after the job's scan found it: the claim
    // must re-check the window, or an email would go out for a follow-up that isn't due.
    const realClaim = FollowUp.findOneAndUpdate.bind(FollowUp);
    vi.spyOn(FollowUp, 'findOneAndUpdate').mockImplementationOnce(((
      ...args: Parameters<typeof realClaim>
    ) =>
      inTenant(tenant, () =>
        FollowUp.updateOne({ _id: moved.followUp._id }, { $set: { dueAt: nextWeek } }),
      ).then(() => realClaim(...args))) as unknown as typeof realClaim);
    mails.length = 0;
    await sendFollowUpEmails(deps, now);
    expect(mails.some((m) => m.subject.includes(moved.lead.name))).toBe(false);
    vi.restoreAllMocks();
  });
});

describe('in-app reminders after the API slept', () => {
  it('announces every missed due follow-up exactly once, even with overlapping runs', async () => {
    const now = new Date();
    const missed = await Promise.all(
      [-180, -60, -1].map((m) => followUpDue(tenant, agent, m * MINUTE, {}, now)),
    );
    await Promise.all(Array.from({ length: 3 }, () => sendDueFollowUpReminders(now)));
    for (const { followUp } of missed) {
      const notes = await inTenant(tenant, () =>
        Notification.countDocuments({ followUpId: followUp._id, type: 'follow_up_due' }),
      );
      expect(notes).toBe(1);
    }
  });
});

import type { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FollowUp } from '../modules/followUps/followUp.model.js';
import { Activity } from '../modules/leads/activity.model.js';
import { Lead, type LeadDocument } from '../modules/leads/lead.model.js';
import { Notification } from '../modules/notifications/notification.model.js';
import { migrateRuleSettings, rulesOf } from '../modules/settings/rules.js';
import { Tenant, type TenantDocument } from '../modules/tenants/tenant.model.js';
import { User } from '../modules/users/user.model.js';
import type { MailMessage } from '../services/mailer.js';
import { withoutTenantScope } from '../db/tenantContext.js';
import {
  dataOf,
  errorOf,
  inTenant,
  makeMember,
  makeTenant,
  type TestUser,
} from '../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../test/memoryMongo.js';
import { createTestApp } from '../test/testApp.js';
import { sendDailyDigests } from './dailyDigest.js';
import { sendFollowUpEmails } from './followUpEmails.js';
import { runSlaRules } from './slaRules.js';

const { app } = createTestApp();
// India time; 14 Dec 2026 is a Monday. Default rules: 4 working hours, 7 days, Mon–Sat 09:30–18:30.
const ist = (local: string) => new Date(`${local}:00+05:30`);
const MON_10 = ist('2026-12-14T10:00');

let tenantA: TenantDocument;
let tenantB: TenantDocument;
let adminA: TestUser;
let agentA: TestUser;
let agentA2: TestUser;
let adminB: TestUser;
let agentB: TestUser;
let phone = 9_700_000_000;

function makeLead(
  tenant: TenantDocument,
  agent: TestUser | null,
  extra: Partial<Record<string, unknown>> = {},
): Promise<LeadDocument> {
  return inTenant(tenant, () =>
    Lead.create({
      name: `Lead ${String(++phone)}`,
      phoneE164: `+91${String(phone)}`,
      assignedTo: agent?.user._id ?? null,
      assignedAt: MON_10,
      lastActivityAt: MON_10,
      createdAt: MON_10,
      status: 'new',
      ...extra,
    }),
  );
}

const fresh = (tenant: TenantDocument, lead: LeadDocument) =>
  inTenant(tenant, () => Lead.findById(lead._id).orFail());

const notesFor = (tenant: TenantDocument, leadId: Types.ObjectId) =>
  inTenant(tenant, () => Notification.find({ leadId }).sort({ _id: 1 }));

beforeAll(async () => {
  await startMemoryMongo();
  tenantA = await makeTenant('Rules A');
  tenantB = await makeTenant('Rules B');
  adminA = await makeMember(tenantA, 'admin@ra.example', 'admin');
  agentA = await makeMember(tenantA, 'agent@ra.example', 'agent');
  agentA2 = await makeMember(tenantA, 'agent2@ra.example', 'agent');
  adminB = await makeMember(tenantB, 'admin@rb.example', 'admin');
  agentB = await makeMember(tenantB, 'agent@rb.example', 'agent');
}, 180_000);

afterAll(async () => {
  await stopMemoryMongo();
});

beforeEach(async () => {
  // Each test starts with no leads, alerts or follow-ups, and default rules.
  await withoutTenantScope('test reset', async () => {
    await Lead.deleteMany({});
    await Notification.deleteMany({});
    await Activity.deleteMany({});
    await FollowUp.deleteMany({});
    await Tenant.updateMany(
      {},
      {
        $set: {
          'settings.autoReassign': { enabled: false, afterHours: 4 },
          'settings.firstContactHours': 4,
          'settings.staleDays': 7,
          rulesLockedUntil: null,
          digestSentFor: null,
        },
      },
    );
  });
});

describe('overdue (SLA-1, SLA-4)', () => {
  it('flags a New lead after 4 working hours, not before, and notifies once', async () => {
    const lead = await makeLead(tenantA, agentA);

    await runSlaRules(ist('2026-12-14T13:59'));
    expect((await fresh(tenantA, lead)).flags?.overdue).toBe(false);

    const summary = await runSlaRules(ist('2026-12-14T14:00'));
    expect(summary.overdue).toBe(1);
    const flagged = await fresh(tenantA, lead);
    expect(flagged.flags?.overdue).toBe(true);
    expect(flagged.flags?.overdueAt).toEqual(ist('2026-12-14T14:00'));

    const notes = await notesFor(tenantA, lead._id);
    expect(notes.map((n) => [n.userId.toString(), n.type]).sort()).toEqual(
      [
        [adminA.id, 'lead_overdue'],
        [agentA.id, 'lead_overdue'],
      ].sort(),
    );
    const activity = await inTenant(tenantA, () => Activity.find({ leadId: lead._id }));
    expect(activity.map((a) => a.type)).toEqual(['flagged']);
    expect(activity[0]?.actorId).toBeNull();

    // Later runs don't repeat the alert.
    await runSlaRules(ist('2026-12-14T14:05'));
    await runSlaRules(ist('2026-12-14T16:00'));
    expect(await notesFor(tenantA, lead._id)).toHaveLength(2);
  });

  it('counts working time only: assigned Saturday evening, overdue Monday 12:30', async () => {
    const lead = await makeLead(tenantA, agentA, {
      assignedAt: ist('2026-12-19T17:30'),
      lastActivityAt: ist('2026-12-19T17:30'),
    });
    await runSlaRules(ist('2026-12-20T23:00')); // Sunday: no time passes
    await runSlaRules(ist('2026-12-21T12:29'));
    expect((await fresh(tenantA, lead)).flags?.overdue).toBe(false);
    await runSlaRules(ist('2026-12-21T12:30'));
    expect((await fresh(tenantA, lead)).flags?.overdue).toBe(true);
  });

  it('skips do-not-call, contacted, closed and unassigned leads', async () => {
    const dnc = await makeLead(tenantA, agentA, { doNotCall: true });
    const contacted = await makeLead(tenantA, agentA, { status: 'contacted' });
    const touched = await makeLead(tenantA, agentA, { firstContactAt: MON_10 });
    const lost = await makeLead(tenantA, agentA, { status: 'lost', lostReason: 'Other' });
    const nobody = await makeLead(tenantA, null);
    const summary = await runSlaRules(ist('2026-12-15T18:00'));
    expect(summary.overdue).toBe(0);
    for (const lead of [dnc, contacted, touched, lost, nobody]) {
      expect((await fresh(tenantA, lead)).flags?.overdue).toBe(false);
    }
  });

  it('is safe when two runs overlap: one set of alerts', async () => {
    const leads = await Promise.all([makeLead(tenantA, agentA), makeLead(tenantA, agentA2)]);
    const now = ist('2026-12-14T15:00');
    const [one, two] = await Promise.all([runSlaRules(now), runSlaRules(now)]);
    expect(one.overdue + two.overdue).toBe(2);
    const notes = await inTenant(tenantA, () =>
      Notification.countDocuments({ leadId: { $in: leads.map((l) => l._id) } }),
    );
    expect(notes).toBe(4); // per lead: its agent + the admin
    const flags = await inTenant(tenantA, () => Activity.countDocuments({ type: 'flagged' }));
    expect(flags).toBe(2);
  });

  it('clears when the agent logs a call, and the next flag alerts again', async () => {
    const lead = await makeLead(tenantA, agentA);
    await runSlaRules(ist('2026-12-14T15:00'));
    expect((await fresh(tenantA, lead)).flags?.overdue).toBe(true);

    const call = await request(app)
      .post(`/api/v1/leads/${lead.id}/activities`)
      .set(agentA.headers)
      .send({ type: 'call', outcome: 'no_answer' });
    expect(call.status).toBe(201);
    const cleared = await fresh(tenantA, lead);
    expect(cleared.flags?.overdue).toBe(false);
    expect(cleared.flags?.overdueAt).toBeNull();

    // A note is activity too, but not a first contact: it clears "stale", not "overdue".
    await inTenant(tenantA, () =>
      Lead.updateOne(
        { _id: lead._id },
        { $set: { 'flags.stale': true, 'flags.staleAt': MON_10, firstContactAt: null } },
      ),
    );
    await request(app)
      .post(`/api/v1/leads/${lead.id}/activities`)
      .set(agentA.headers)
      .send({ type: 'note', note: 'Asked a colleague' });
    expect((await fresh(tenantA, lead)).flags?.stale).toBe(false);
  });
});

describe('stale (SLA-2)', () => {
  it('flags an open lead with no activity for 7 days and clears itself once touched', async () => {
    const lead = await makeLead(tenantA, agentA, {
      status: 'contacted',
      firstContactAt: MON_10,
    });
    await runSlaRules(ist('2026-12-21T09:59'));
    expect((await fresh(tenantA, lead)).flags?.stale).toBe(false);
    const summary = await runSlaRules(ist('2026-12-21T10:00'));
    expect(summary.stale).toBe(1);
    expect((await fresh(tenantA, lead)).flags?.stale).toBe(true);
    expect((await notesFor(tenantA, lead._id)).map((n) => n.type)).toEqual([
      'lead_stale',
      'lead_stale',
    ]);

    // Activity recorded elsewhere (e.g. directly): the next run lifts the flag.
    await inTenant(tenantA, () =>
      Lead.updateOne({ _id: lead._id }, { $set: { lastActivityAt: ist('2026-12-21T10:01') } }),
    );
    const after = await runSlaRules(ist('2026-12-21T10:05'));
    expect(after.cleared).toBe(1);
    expect((await fresh(tenantA, lead)).flags?.stale).toBe(false);
  });

  it('drops the flags of a lead that was closed', async () => {
    const lead = await makeLead(tenantA, agentA, {
      status: 'won',
      flags: { overdue: true, stale: true, overdueAt: MON_10, staleAt: MON_10 },
    });
    await runSlaRules(ist('2026-12-14T11:00'));
    const after = await fresh(tenantA, lead);
    expect(after.flags?.overdue).toBe(false);
    expect(after.flags?.stale).toBe(false);
  });

  it('scheduling a follow-up resets the stale clock', async () => {
    const lead = await makeLead(tenantA, agentA, {
      status: 'contacted',
      flags: { stale: true, staleAt: MON_10 },
    });
    const res = await request(app)
      .post(`/api/v1/leads/${lead.id}/follow-up`)
      .set(agentA.headers)
      .send({ dueAt: new Date(Date.now() + 86_400_000).toISOString() });
    expect(res.status).toBe(201);
    expect((await fresh(tenantA, lead)).flags?.stale).toBe(false);
  });
});

describe('auto-reassign (SLA-3)', () => {
  async function enable(tenant: TenantDocument, afterHours: number) {
    await Tenant.updateOne(
      { _id: tenant._id },
      { $set: { 'settings.autoReassign': { enabled: true, afterHours } } },
    );
  }

  it('moves a flagged lead untouched for afterHours more to the next agent', async () => {
    await enable(tenantA, 2);
    const lead = await makeLead(tenantA, agentA);
    await runSlaRules(ist('2026-12-14T14:00')); // flagged at 14:00
    await runSlaRules(ist('2026-12-14T15:59'));
    expect((await fresh(tenantA, lead)).assignedTo?.toString()).toBe(agentA.id);

    const summary = await runSlaRules(ist('2026-12-14T16:00'));
    expect(summary.reassigned).toBe(1);
    const moved = await fresh(tenantA, lead);
    expect(moved.assignedTo?.toString()).toBe(agentA2.id);
    // The new owner starts clean.
    expect(moved.flags?.overdue).toBe(false);
    expect(moved.flags?.overdueAt).toBeNull();

    const activity = await inTenant(tenantA, () =>
      Activity.findOne({ leadId: lead._id, type: 'reassigned' }).orFail(),
    );
    expect(activity.actorId).toBeNull();
    expect(activity.payload).toMatchObject({
      from: agentA.user._id,
      to: agentA2.user._id,
      reason: 'rule',
      rule: 'overdue',
    });
    const note = await inTenant(tenantA, () =>
      Notification.findOne({ type: 'lead_assigned', leadId: lead._id }).orFail(),
    );
    expect(note.userId.toString()).toBe(agentA2.id);
  });

  it('does nothing when switched off or when no other agent can take it', async () => {
    const lead = await makeLead(tenantA, agentA);
    await runSlaRules(ist('2026-12-14T14:00'));
    expect((await runSlaRules(ist('2026-12-15T18:00'))).reassigned).toBe(0);

    await enable(tenantA, 1);
    await inTenant(tenantA, () =>
      User.updateOne({ _id: agentA2.user._id }, { $set: { availability: 'away' } }),
    );
    try {
      expect((await runSlaRules(ist('2026-12-15T18:00'))).reassigned).toBe(0);
      const still = await fresh(tenantA, lead);
      expect(still.assignedTo?.toString()).toBe(agentA.id);
      expect(still.flags?.overdue).toBe(true);
    } finally {
      await inTenant(tenantA, () =>
        User.updateOne({ _id: agentA2.user._id }, { $set: { availability: 'available' } }),
      );
    }
  });

  it('never hands a lead to another business', async () => {
    await enable(tenantB, 1);
    const lead = await makeLead(tenantB, agentB);
    await runSlaRules(ist('2026-12-14T14:00'));
    await runSlaRules(ist('2026-12-15T18:00'));
    // Business B has one agent: the lead stays with them, never with an agent of A.
    expect((await fresh(tenantB, lead)).assignedTo?.toString()).toBe(agentB.id);
  });
});

describe('business isolation', () => {
  it('alerts only the business that owns the lead', async () => {
    const leadA = await makeLead(tenantA, agentA);
    const leadB = await makeLead(tenantB, agentB);
    await runSlaRules(ist('2026-12-14T15:00'));

    const forA = await inTenant(tenantA, () => Notification.find({}));
    const forB = await inTenant(tenantB, () => Notification.find({}));
    expect(forA.every((n) => n.leadId?.equals(leadA._id))).toBe(true);
    expect(forB.every((n) => n.leadId?.equals(leadB._id))).toBe(true);
    expect(forB.map((n) => n.userId.toString()).sort()).toEqual([adminB.id, agentB.id].sort());

    // B's admin can't see A's flagged lead through the filter either.
    const list = await request(app).get('/api/v1/leads?flags=overdue').set(adminB.headers);
    expect(dataOf<{ id: string }[]>(list).map((l) => l.id)).toEqual([leadB.id]);
  });

  it('a suspended business is not evaluated', async () => {
    await Tenant.updateOne({ _id: tenantB._id }, { $set: { status: 'suspended' } });
    try {
      const lead = await makeLead(tenantB, agentB);
      await runSlaRules(ist('2026-12-14T15:00'));
      expect((await fresh(tenantB, lead)).flags?.overdue).toBe(false);
    } finally {
      await Tenant.updateOne({ _id: tenantB._id }, { $set: { status: 'active' } });
    }
  });
});

describe('dashboard counts', () => {
  it('reports overdue and stale counts for the needs-attention panel', async () => {
    await makeLead(tenantA, agentA);
    await makeLead(tenantA, agentA2, { status: 'contacted', firstContactAt: MON_10 });
    await runSlaRules(ist('2026-12-21T10:00'));
    const res = await request(app).get('/api/v1/reports/summary').set(adminA.headers);
    expect(res.status).toBe(200);
    expect(dataOf<{ attention: unknown }>(res).attention).toEqual({
      overdue: 1,
      stale: 2,
      needsAssignment: 0,
    });
    const forOne = await request(app)
      .get(`/api/v1/reports/summary?agentId=${agentA2.id}`)
      .set(adminA.headers);
    expect(
      dataOf<{ attention: { overdue: number; stale: number } }>(forOne).attention,
    ).toMatchObject({ overdue: 0, stale: 1 });
  });
});

describe('rule settings (SET-3)', () => {
  it('returns the defaults and saves partial changes', async () => {
    const get = await request(app).get('/api/v1/settings').set(adminA.headers);
    expect(dataOf<{ rules: unknown }>(get).rules).toEqual({
      firstContactHours: 4,
      staleDays: 7,
      autoReassign: { enabled: false, afterHours: 4 },
      workingHours: { days: [1, 2, 3, 4, 5, 6], start: '09:30', end: '18:30' },
    });

    const patch = await request(app)
      .patch('/api/v1/settings')
      .set(adminA.headers)
      .send({
        rules: {
          firstContactHours: 2,
          autoReassign: { enabled: true },
          workingHours: { days: [5, 1, 1, 3], end: '20:00' },
        },
      });
    expect(patch.status).toBe(200);
    expect(dataOf<{ rules: unknown }>(patch).rules).toEqual({
      firstContactHours: 2,
      staleDays: 7,
      autoReassign: { enabled: true, afterHours: 4 },
      workingHours: { days: [1, 3, 5], start: '09:30', end: '20:00' },
    });
    // B is untouched.
    const other = await request(app).get('/api/v1/settings').set(adminB.headers);
    expect(dataOf<{ rules: { firstContactHours: number } }>(other).rules.firstContactHours).toBe(4);

    await request(app)
      .patch('/api/v1/settings')
      .set(adminA.headers)
      .send({ rules: { workingHours: { days: [1, 2, 3, 4, 5, 6], end: '18:30' } } });
  });

  it('rejects bad values, agents and unknown fields', async () => {
    const send = (body: object, who: TestUser = adminA) =>
      request(app).patch('/api/v1/settings').set(who.headers).send(body);
    const backwards = await send({ rules: { workingHours: { start: '19:00', end: '09:00' } } });
    expect(backwards.status).toBe(400);
    expect(errorOf(backwards).fields?.['rules.workingHours.end']).toBeDefined();
    expect((await send({ rules: { firstContactHours: 0 } })).status).toBe(400);
    expect((await send({ rules: { workingHours: { days: [] } } })).status).toBe(400);
    expect((await send({ rules: { workingHours: { start: '9:30' } } })).status).toBe(400);
    expect((await send({ rules: { tenantId: tenantB.id } })).status).toBe(400);
    expect((await send({ rules: { staleDays: 3 } }, agentA)).status).toBe(403);
  });

  it('upgrades the old boolean autoReassign', async () => {
    await Tenant.collection.updateOne(
      { _id: tenantB._id },
      { $set: { 'settings.autoReassign': true }, $unset: { 'settings.workingHours': '' } },
    );
    expect(rulesOf({ autoReassign: true }).autoReassign).toEqual({ enabled: true, afterHours: 4 });
    expect(await migrateRuleSettings()).toBe(2);
    expect(await migrateRuleSettings()).toBe(0); // idempotent
    const raw = await Tenant.collection.findOne({ _id: tenantB._id });
    expect(raw?.settings).toMatchObject({
      autoReassign: { enabled: true, afterHours: 4 },
      workingHours: { start: '09:30', end: '18:30' },
    });
    const after = await request(app).get('/api/v1/settings').set(adminB.headers);
    expect(dataOf<{ rules: { autoReassign: unknown } }>(after).rules.autoReassign).toEqual({
      enabled: true,
      afterHours: 4,
    });
  });
});

describe('email preferences and emails (FUP-3, FUP-4)', () => {
  const mails: MailMessage[] = [];
  const deps = {
    mailer: {
      send(m: MailMessage) {
        mails.push(m);
        return Promise.resolve();
      },
    },
    clientUrl: 'http://localhost:5173',
  };

  beforeEach(() => {
    mails.length = 0;
  });

  it('lets a user read and change their email preferences', async () => {
    const me = await request(app).get('/api/v1/users/me').set(agentA.headers);
    expect(dataOf<{ emailPrefs: unknown }>(me).emailPrefs).toEqual({
      followUpReminders: true,
      dailyDigest: true,
    });
    const off = await request(app)
      .patch('/api/v1/users/me/email-prefs')
      .set(agentA.headers)
      .send({ followUpReminders: false });
    expect(off.status).toBe(200);
    expect(dataOf<{ emailPrefs: unknown }>(off).emailPrefs).toEqual({
      followUpReminders: false,
      dailyDigest: true,
    });
    const bad = await request(app)
      .patch('/api/v1/users/me/email-prefs')
      .set(agentA.headers)
      .send({ role: 'admin' });
    expect(bad.status).toBe(400);
    await request(app)
      .patch('/api/v1/users/me/email-prefs')
      .set(agentA.headers)
      .send({ followUpReminders: true });
  });

  it('emails a reminder 15 minutes before, once, and respects the preference', async () => {
    const now = new Date();
    const soon = new Date(now.getTime() + 10 * 60_000);
    const lead = await makeLead(tenantA, agentA, { status: 'contacted' });
    const lead2 = await makeLead(tenantA, agentA2, { status: 'contacted' });
    const later = await makeLead(tenantA, agentA, { status: 'contacted' });
    await inTenant(tenantA, () =>
      FollowUp.create([
        { leadId: lead._id, agentId: agentA.user._id, dueAt: soon, note: 'Bring the brochure' },
        { leadId: lead2._id, agentId: agentA2.user._id, dueAt: soon },
        { leadId: later._id, agentId: agentA.user._id, dueAt: new Date(now.getTime() + 3_600_000) },
      ]),
    );
    await inTenant(tenantA, () =>
      User.updateOne(
        { _id: agentA2.user._id },
        { $set: { 'emailPrefs.followUpReminders': false } },
      ),
    );
    try {
      expect(await sendFollowUpEmails(deps, now)).toBe(1);
      expect(await sendFollowUpEmails(deps, now)).toBe(0);
      expect(mails).toHaveLength(1);
      expect(mails[0]?.to).toBe('agent@ra.example');
      expect(mails[0]?.subject).toContain(lead.name);
      expect(mails[0]?.text).toContain('Bring the brochure');
      expect(mails[0]?.text).not.toContain(lead.phoneE164);
    } finally {
      await inTenant(tenantA, () =>
        User.updateOne(
          { _id: agentA2.user._id },
          { $set: { 'emailPrefs.followUpReminders': true } },
        ),
      );
    }
  });

  it('sends the 9:00 digest once per day per agent with something to do', async () => {
    const lead = await makeLead(tenantA, agentA, { status: 'contacted' });
    const overdue = await makeLead(tenantA, agentA);
    await inTenant(tenantA, () =>
      Promise.all([
        FollowUp.create({
          leadId: lead._id,
          agentId: agentA.user._id,
          dueAt: ist('2026-12-15T15:00'),
        }),
        Lead.updateOne({ _id: overdue._id }, { $set: { 'flags.overdue': true } }),
      ]),
    );
    expect(await sendDailyDigests(deps, ist('2026-12-15T08:59'))).toBe(0);
    expect(await sendDailyDigests(deps, ist('2026-12-15T09:00'))).toBe(1);
    expect(await sendDailyDigests(deps, ist('2026-12-15T09:05'))).toBe(0); // once a day
    expect(mails).toHaveLength(1);
    expect(mails[0]?.to).toBe('agent@ra.example');
    expect(mails[0]?.subject).toBe('Your day in Scoop: 1 due today, 1 overdue');
    expect(mails[0]?.text).toContain(lead.name);
    expect(mails[0]?.text).toContain(overdue.name);
    // Agent B has nothing to do: no email. Next day it runs again.
    expect(await sendDailyDigests(deps, ist('2026-12-16T09:00'))).toBe(1);
  });
});

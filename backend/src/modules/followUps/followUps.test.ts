import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sendDueFollowUpReminders } from '../../jobs/followUpReminders.js';
import {
  dataOf,
  errorOf,
  inTenant,
  makeMember,
  makeTenant,
  paginationOf,
  type TestUser,
} from '../../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp } from '../../test/testApp.js';
import { Activity } from '../leads/activity.model.js';
import { Lead, type LeadDocument } from '../leads/lead.model.js';
import { Notification } from '../notifications/notification.model.js';
import type { TenantDocument } from '../tenants/tenant.model.js';
import { FollowUp } from './followUp.model.js';

const { app } = createTestApp();
let tenantA: TenantDocument;
let tenantB: TenantDocument;
let adminA: TestUser;
let agentA: TestUser;
let otherAgentA: TestUser;
let adminB: TestUser;
let phone = 9_600_000_000;

const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

function leadFor(tenant: TenantDocument, agent: TestUser | null): Promise<LeadDocument> {
  return inTenant(tenant, () =>
    Lead.create({
      name: 'Follow Me',
      phoneE164: `+91${String(++phone)}`,
      assignedTo: agent?.user._id ?? null,
      status: 'contacted',
    }),
  );
}

function schedule(user: TestUser, leadId: string, dueAt: string, note?: string) {
  return request(app)
    .post(`/api/v1/leads/${leadId}/follow-up`)
    .set(user.headers)
    .send({ dueAt, ...(note ? { note } : {}) });
}

beforeAll(async () => {
  await startMemoryMongo();
  tenantA = await makeTenant('Follow A');
  tenantB = await makeTenant('Follow B');
  adminA = await makeMember(tenantA, 'admin@fa.example', 'admin');
  agentA = await makeMember(tenantA, 'agent@fa.example', 'agent');
  otherAgentA = await makeMember(tenantA, 'other@fa.example', 'agent');
  adminB = await makeMember(tenantB, 'admin@fb.example', 'admin');
}, 180_000);

afterAll(async () => {
  await stopMemoryMongo();
});

describe('POST /leads/:id/follow-up', () => {
  it('schedules one follow-up per lead (again = reschedule) and keeps nextFollowUpAt in sync', async () => {
    const lead = await leadFor(tenantA, agentA);
    const first = await schedule(agentA, lead.id, inHours(2), 'Call about the 2BHK');
    expect(first.status).toBe(201);
    expect(dataOf<{ agent: { id: string } }>(first).agent.id).toBe(agentA.id);

    const later = inHours(30);
    const second = await schedule(agentA, lead.id, later);
    expect(second.status).toBe(201);
    const pending = await inTenant(tenantA, () =>
      FollowUp.find({ leadId: lead._id, status: 'pending' }),
    );
    expect(pending).toHaveLength(1);
    const fresh = await inTenant(tenantA, () => Lead.findById(lead._id));
    expect(fresh?.nextFollowUpAt?.toISOString()).toBe(later);
    const set = await inTenant(tenantA, () =>
      Activity.find({ leadId: lead._id, type: 'follow_up_set' }).sort({ _id: 1 }),
    );
    expect(set).toHaveLength(2);
    expect(set[1]?.payload).toMatchObject({ rescheduled: true });
  });

  it('validates the time and refuses closed leads', async () => {
    const lead = await leadFor(tenantA, agentA);
    const past = await schedule(agentA, lead.id, inHours(-2));
    expect(past.status).toBe(400);
    expect(errorOf(past).fields).toHaveProperty('dueAt');
    await inTenant(tenantA, () =>
      Lead.updateOne({ _id: lead._id }, { status: 'won', wonValue: 100 }),
    );
    expect((await schedule(agentA, lead.id, inHours(2))).status).toBe(400);
  });

  it("returns 404 for another agent's lead and another business's lead", async () => {
    const lead = await leadFor(tenantA, agentA);
    expect((await schedule(otherAgentA, lead.id, inHours(2))).status).toBe(404);
    expect((await schedule(adminB, lead.id, inHours(2))).status).toBe(404);
  });
});

describe('GET /follow-ups and PATCH /follow-ups/:id', () => {
  it('lists due follow-ups (overdue first and flagged), own only for agents', async () => {
    const tenant = await makeTenant('Due Co');
    const agent = await makeMember(tenant, 'agent@due.example', 'agent');
    const other = await makeMember(tenant, 'other@due.example', 'agent');
    const overdueLead = await leadFor(tenant, agent);
    const laterLead = await leadFor(tenant, agent);
    const othersLead = await leadFor(tenant, other);
    await inTenant(tenant, () =>
      FollowUp.insertMany([
        {
          leadId: overdueLead._id,
          agentId: agent.user._id,
          dueAt: new Date(Date.now() - 3_600_000),
        },
        {
          leadId: laterLead._id,
          agentId: agent.user._id,
          dueAt: new Date(Date.now() + 3 * 86_400_000),
        },
        { leadId: othersLead._id, agentId: other.user._id, dueAt: new Date(Date.now() - 60_000) },
      ]),
    );

    const today = await request(app).get('/api/v1/follow-ups?when=today').set(agent.headers);
    expect(today.status).toBe(200);
    const items = dataOf<{ leadId: string; overdue: boolean; lead: { name: string } }[]>(today);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      leadId: overdueLead.id,
      overdue: true,
      lead: { name: 'Follow Me' },
    });

    const all = await request(app).get('/api/v1/follow-ups?when=all').set(agent.headers);
    expect(paginationOf(all).total).toBe(2);
    const upcoming = await request(app).get('/api/v1/follow-ups?when=upcoming').set(agent.headers);
    expect(dataOf<{ leadId: string }[]>(upcoming).map((f) => f.leadId)).toEqual([laterLead.id]);
  });

  it('marks done (clears nextFollowUpAt, logs it); others get 404', async () => {
    const lead = await leadFor(tenantA, agentA);
    const created = await schedule(agentA, lead.id, inHours(1));
    const id = dataOf<{ id: string }>(created).id;

    expect(
      (
        await request(app)
          .patch(`/api/v1/follow-ups/${id}`)
          .set(otherAgentA.headers)
          .send({ action: 'done' })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .patch(`/api/v1/follow-ups/${id}`)
          .set(adminB.headers)
          .send({ action: 'done' })
      ).status,
    ).toBe(404);
    expect(
      (await request(app).get(`/api/v1/follow-ups?leadId=${lead.id}&when=all`).set(adminB.headers))
        .body,
    ).toMatchObject({ data: [] });

    const done = await request(app)
      .patch(`/api/v1/follow-ups/${id}`)
      .set(agentA.headers)
      .send({ action: 'done', note: 'Booked a visit' });
    expect(done.status).toBe(200);
    expect(dataOf<{ status: string }>(done).status).toBe('done');
    const fresh = await inTenant(tenantA, () => Lead.findById(lead._id));
    expect(fresh?.nextFollowUpAt).toBeNull();
    const again = await request(app)
      .patch(`/api/v1/follow-ups/${id}`)
      .set(agentA.headers)
      .send({ action: 'cancel' });
    expect(again.status).toBe(400);
  });

  it('cancels the pending follow-up when the lead is closed', async () => {
    const lead = await leadFor(tenantA, agentA);
    await schedule(agentA, lead.id, inHours(5));
    const res = await request(app)
      .post(`/api/v1/leads/${lead.id}/status`)
      .set(agentA.headers)
      .send({ status: 'won', wonValue: 500_000 });
    expect(res.status).toBe(200);
    expect(dataOf<{ nextFollowUpAt: string | null }>(res).nextFollowUpAt).toBeNull();
    const pending = await inTenant(tenantA, () =>
      FollowUp.countDocuments({ leadId: lead._id, status: 'pending' }),
    );
    expect(pending).toBe(0);
  });

  it('moves pending follow-ups with a reassigned lead', async () => {
    const lead = await leadFor(tenantA, agentA);
    await schedule(agentA, lead.id, inHours(5));
    await request(app)
      .post('/api/v1/leads/assign')
      .set(adminA.headers)
      .send({ leadIds: [lead.id], agentId: otherAgentA.id });
    const followUp = await inTenant(tenantA, () =>
      FollowUp.findOne({ leadId: lead._id, status: 'pending' }),
    );
    expect(followUp?.agentId.toString()).toBe(otherAgentA.id);
  });
});

describe('due notifications', () => {
  it('notifies the agent once when a follow-up is due; GET /notifications + mark read', async () => {
    const tenant = await makeTenant('Notify Co');
    const agent = await makeMember(tenant, 'agent@notify.example', 'agent');
    const outsider = await makeMember(tenant, 'outsider@notify.example', 'agent');
    const lead = await leadFor(tenant, agent);
    const future = await leadFor(tenant, agent);
    await inTenant(tenant, () =>
      FollowUp.insertMany([
        {
          leadId: lead._id,
          agentId: agent.user._id,
          dueAt: new Date(Date.now() - 1000),
          note: 'Ask about budget',
        },
        { leadId: future._id, agentId: agent.user._id, dueAt: new Date(Date.now() + 3_600_000) },
      ]),
    );

    expect(await sendDueFollowUpReminders()).toBeGreaterThanOrEqual(1);
    expect(await sendDueFollowUpReminders()).toBe(0); // only once

    const list = await request(app).get('/api/v1/notifications').set(agent.headers);
    expect(list.status).toBe(200);
    const body = list.body as {
      unreadCount: number;
      data: { id: string; type: string; title: string; leadId: string }[];
    };
    expect(body.unreadCount).toBe(1);
    expect(body.data[0]).toMatchObject({
      type: 'follow_up_due',
      title: 'Follow up with Follow Me',
      leadId: lead.id,
    });

    // Other users can't mark it read
    const id = body.data[0]?.id ?? '';
    await request(app)
      .post('/api/v1/notifications/read')
      .set(outsider.headers)
      .send({ ids: [id] });
    expect(await inTenant(tenant, () => Notification.countDocuments({ readAt: null }))).toBe(1);
    const read = await request(app)
      .post('/api/v1/notifications/read')
      .set(agent.headers)
      .send({ all: true });
    expect(dataOf<{ unreadCount: number }>(read).unreadCount).toBe(0);
    const bad = await request(app).post('/api/v1/notifications/read').set(agent.headers).send({});
    expect(bad.status).toBe(400);
  });
});

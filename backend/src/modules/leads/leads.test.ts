import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
import type { TenantDocument } from '../tenants/tenant.model.js';
import { Types } from 'mongoose';
import { AuditLog } from '../audit/auditLog.model.js';
import { Activity } from './activity.model.js';
import { Lead } from './lead.model.js';

const { app } = createTestApp();

let tenantA: TenantDocument;
let tenantB: TenantDocument;
let adminA: TestUser;
let agentA1: TestUser;
let agentA2: TestUser;
let adminB: TestUser;
let agentB: TestUser;
let phoneCounter = 0;

interface LeadBody {
  id: string;
  status: string;
  phoneE164: string | null;
  assignedTo: string | null;
  firstContactAt: string | null;
  lostReason: string | null;
  wonValue: number | null;
  closedAt: string | null;
}

/** A fresh valid Indian mobile number each call. */
function nextPhone(): string {
  phoneCounter += 1;
  return `98${String(phoneCounter).padStart(8, '0')}`;
}

async function createLead(as: TestUser, body: Record<string, unknown> = {}): Promise<LeadBody> {
  const res = await request(app)
    .post('/api/v1/leads')
    .set(as.headers)
    .send({ name: 'Test Lead', phone: nextPhone(), ...body });
  expect(res.status).toBe(201);
  return dataOf<LeadBody>(res);
}

async function insertLead(name: string, agent?: TestUser): Promise<{ id: string }> {
  const lead = await inTenant(tenantA, () =>
    Lead.create({
      name,
      phoneE164: `+91${nextPhone()}`,
      assignedTo: agent?.user._id ?? null,
    }),
  );
  return { id: lead.id };
}

const setStatus = (as: TestUser, id: string, body: Record<string, unknown>) =>
  request(app).post(`/api/v1/leads/${id}/status`).set(as.headers).send(body);

beforeAll(async () => {
  await startMemoryMongo();
  tenantA = await makeTenant('Leads A');
  tenantB = await makeTenant('Leads B');
  adminA = await makeMember(tenantA, 'admin@leads-a.example', 'admin');
  agentA1 = await makeMember(tenantA, 'agent1@leads-a.example', 'agent');
  agentA2 = await makeMember(tenantA, 'agent2@leads-a.example', 'agent');
  adminB = await makeMember(tenantB, 'admin@leads-b.example', 'admin');
  agentB = await makeMember(tenantB, 'agent@leads-b.example', 'agent');
}, 180_000);

afterAll(async () => {
  await stopMemoryMongo();
});

describe('POST /leads', () => {
  it('normalises the phone with the business country and records a created activity', async () => {
    const lead = await createLead(adminA, { phone: '098765-11111', assignedTo: agentA1.id });
    expect(lead.phoneE164).toBe('+919876511111');
    expect(lead.assignedTo).toBe(agentA1.id);
    const created = await inTenant(tenantA, () =>
      Activity.findOne({ leadId: lead.id, type: 'created' }),
    );
    expect(created).not.toBeNull();
  });

  it('assigns an agent’s own lead to themselves, ignoring assignedTo', async () => {
    const lead = await createLead(agentA1, { assignedTo: agentA2.id });
    expect(lead.assignedTo).toBe(agentA1.id);
  });

  it('needs a phone or an email, and a valid phone', async () => {
    const none = await request(app).post('/api/v1/leads').set(adminA.headers).send({ name: 'X' });
    expect(none.status).toBe(400);
    expect(errorOf(none).fields).toHaveProperty('phone');
    const bad = await request(app)
      .post('/api/v1/leads')
      .set(adminA.headers)
      .send({ name: 'X', phone: '12345' });
    expect(errorOf(bad).fields).toEqual({ phone: ['Must be a valid phone number'] });
  });

  it('refuses an assignee who is not an active agent of this business', async () => {
    const res = await request(app)
      .post('/api/v1/leads')
      .set(adminA.headers)
      .send({ name: 'X', phone: nextPhone(), assignedTo: agentB.id });
    expect(res.status).toBe(400);
    expect(errorOf(res).fields).toHaveProperty('assignedTo');
  });
});

describe('duplicate detection', () => {
  it('rejects the same phone in another format, or the same email (409 DUPLICATE_LEAD)', async () => {
    const original = await createLead(adminA, {
      phone: '+91 98111 22233',
      email: 'dup@example.com',
      assignedTo: agentA1.id,
    });

    const samePhone = await request(app)
      .post('/api/v1/leads')
      .set(adminA.headers)
      .send({ name: 'Again', phone: '9811122233' });
    expect(samePhone.status).toBe(409);
    expect(errorOf(samePhone)).toMatchObject({
      code: 'DUPLICATE_LEAD',
      details: { existingLeadId: original.id },
    });

    const sameEmail = await request(app)
      .post('/api/v1/leads')
      .set(adminA.headers)
      .send({ name: 'Again', email: 'DUP@example.com' });
    expect(errorOf(sameEmail).code).toBe('DUPLICATE_LEAD');
  });

  it('hides the existing id from an agent who may not open that lead', async () => {
    await createLead(adminA, { phone: '9811100001', assignedTo: agentA1.id });
    const res = await request(app)
      .post('/api/v1/leads')
      .set(agentA2.headers)
      .send({ name: 'Mine?', phone: '9811100001' });
    expect(res.status).toBe(409);
    expect(errorOf(res).details).toBeUndefined();
  });

  it('allows the same phone in another business', async () => {
    await createLead(adminA, { phone: '9811100002' });
    const res = await request(app)
      .post('/api/v1/leads')
      .set(adminB.headers)
      .send({ name: 'Other business', phone: '9811100002' });
    expect(res.status).toBe(201);
  });
});

describe('GET /leads', () => {
  it('agents see only their own leads, admins see all; paginated', async () => {
    const mine = await createLead(adminA, { assignedTo: agentA2.id, name: 'Agent two lead' });
    const theirs = await createLead(adminA, { assignedTo: agentA1.id });

    const asAgent = await request(app).get('/api/v1/leads?limit=100').set(agentA2.headers);
    const agentIds = dataOf<LeadBody[]>(asAgent).map((l) => l.id);
    expect(agentIds).toContain(mine.id);
    expect(agentIds).not.toContain(theirs.id);
    // assignedTo is ignored for agents
    const sneaky = await request(app)
      .get(`/api/v1/leads?assignedTo=${agentA1.id}`)
      .set(agentA2.headers);
    expect(dataOf<LeadBody[]>(sneaky).every((l) => l.assignedTo === agentA2.id)).toBe(true);

    const asAdmin = await request(app).get('/api/v1/leads?limit=2').set(adminA.headers);
    expect(dataOf<LeadBody[]>(asAdmin)).toHaveLength(2);
    expect(paginationOf(asAdmin)).toMatchObject({ page: 1, limit: 2 });
    expect(paginationOf(asAdmin).total as number).toBeGreaterThan(2);
  });

  it('never shows another business’s leads', async () => {
    const res = await request(app).get('/api/v1/leads?limit=100').set(adminB.headers);
    expect(dataOf<LeadBody[]>(res).every((l) => l.phoneE164 !== '+919876511111')).toBe(true);
  });

  it('filters by status, unassigned and search (name or phone digits)', async () => {
    const unassigned = await createLead(adminA, { name: 'Zebra Unassigned', phone: '9822233344' });
    const byName = await request(app).get('/api/v1/leads?search=zebra').set(adminA.headers);
    expect(dataOf<LeadBody[]>(byName).map((l) => l.id)).toEqual([unassigned.id]);
    const byPhone = await request(app).get('/api/v1/leads?search=22233344').set(adminA.headers);
    expect(dataOf<LeadBody[]>(byPhone).map((l) => l.id)).toEqual([unassigned.id]);
    const pool = await request(app)
      .get('/api/v1/leads?assignedTo=unassigned&limit=100')
      .set(adminA.headers);
    expect(dataOf<LeadBody[]>(pool).every((l) => l.assignedTo === null)).toBe(true);
    const contacted = await request(app).get('/api/v1/leads?status=won,lost').set(adminA.headers);
    expect(dataOf<LeadBody[]>(contacted).every((l) => ['won', 'lost'].includes(l.status))).toBe(
      true,
    );
    const bad = await request(app).get('/api/v1/leads?status=open').set(adminA.headers);
    expect(bad.status).toBe(400);
  });

  it('filters by the day a lead was closed, in the business time zone', async () => {
    // Inserted directly: these tests stay clear of the lead-creation rate limit.
    const lead = await insertLead('Closed Today', agentA1);
    await setStatus(agentA1, lead.id, { status: 'contacted' });
    await setStatus(agentA1, lead.id, { status: 'won', wonValue: 100 });
    const day = (offset: number) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: tenantA.timezone }).format(
        new Date(Date.now() + offset * 86_400_000),
      );
    const closedOn = (from: string, to: string) =>
      request(app)
        .get('/api/v1/leads')
        .query({ search: 'Closed Today', dateField: 'closedAt', from, to })
        .set(adminA.headers);
    expect(dataOf<LeadBody[]>(await closedOn(day(0), day(0))).map((l) => l.id)).toEqual([lead.id]);
    expect(dataOf<LeadBody[]>(await closedOn(day(-3), day(-1)))).toEqual([]);
    // Created today too, so the creation-date filter finds it as well.
    const created = await request(app)
      .get('/api/v1/leads')
      .query({ search: 'Closed Today', from: day(0), to: day(0) })
      .set(adminA.headers);
    expect(dataOf<LeadBody[]>(created)).toHaveLength(1);
    const backwards = await closedOn(day(0), day(-1));
    expect(backwards.status).toBe(400);
    expect(errorOf(backwards).fields).toHaveProperty(['query.from']);
  });

  it('sorts by name, and puts leads without a follow-up or activity last', async () => {
    const b = await insertLead('Sortable Bravo');
    const a = await insertLead('Sortable Alpha');
    const c = await insertLead('Sortable Charlie');
    await inTenant(tenantA, async () => {
      await Lead.updateOne(
        { _id: c.id },
        { $set: { nextFollowUpAt: new Date(Date.now() + 86_400_000), lastActivityAt: new Date() } },
      );
      await Lead.updateOne(
        { _id: b.id },
        { $set: { nextFollowUpAt: new Date(Date.now() + 3_600_000) } },
      );
    });
    const ids = async (sort: string) =>
      dataOf<LeadBody[]>(
        await request(app)
          .get('/api/v1/leads')
          .query({ search: 'Sortable', sort })
          .set(adminA.headers),
      ).map((l) => l.id);
    expect(await ids('name')).toEqual([a.id, b.id, c.id]);
    expect(await ids('nameDesc')).toEqual([c.id, b.id, a.id]);
    expect(await ids('followUp')).toEqual([b.id, c.id, a.id]);
    expect(await ids('followUpLatest')).toEqual([c.id, b.id, a.id]);
    expect((await ids('leastRecentActivity'))[0]).toBe(c.id);
    expect((await request(app).get('/api/v1/leads?sort=random').set(adminA.headers)).status).toBe(
      400,
    );
  });
});

describe('access: other businesses and other agents get 404', () => {
  it('every lead endpoint returns 404 across businesses', async () => {
    const lead = await createLead(adminA, { assignedTo: agentA1.id });
    const id = lead.id;
    const calls = [
      request(app).get(`/api/v1/leads/${id}`).set(adminB.headers),
      request(app).patch(`/api/v1/leads/${id}`).set(adminB.headers).send({ name: 'X' }),
      request(app).delete(`/api/v1/leads/${id}`).set(adminB.headers),
      request(app)
        .post(`/api/v1/leads/${id}/status`)
        .set(adminB.headers)
        .send({ status: 'contacted' }),
      request(app)
        .post(`/api/v1/leads/${id}/activities`)
        .set(adminB.headers)
        .send({ type: 'note', note: 'hi' }),
      request(app).get(`/api/v1/leads/${id}/activities`).set(adminB.headers),
      request(app).get(`/api/v1/leads/${id}`).set(agentB.headers),
    ];
    for (const res of await Promise.all(calls)) {
      expect(res.status).toBe(404);
      expect(errorOf(res).code).toBe('NOT_FOUND');
    }
    // Bulk assign by the other business touches nothing.
    const assign = await request(app)
      .post('/api/v1/leads/assign')
      .set(adminB.headers)
      .send({ leadIds: [id], agentId: agentB.id });
    expect(dataOf(assign)).toMatchObject({ assigned: 0, notFound: 1 });
    const after = await inTenant(tenantA, () => Lead.findById(id));
    expect(after?.assignedTo?.toString()).toBe(agentA1.id);
  });

  it('an agent cannot see or change another agent’s lead', async () => {
    const lead = await createLead(adminA, { assignedTo: agentA1.id });
    const calls = [
      request(app).get(`/api/v1/leads/${lead.id}`).set(agentA2.headers),
      request(app).patch(`/api/v1/leads/${lead.id}`).set(agentA2.headers).send({ name: 'X' }),
      request(app)
        .post(`/api/v1/leads/${lead.id}/status`)
        .set(agentA2.headers)
        .send({ status: 'contacted' }),
      request(app)
        .post(`/api/v1/leads/${lead.id}/activities`)
        .set(agentA2.headers)
        .send({ type: 'call', outcome: 'busy' }),
      request(app).get(`/api/v1/leads/${lead.id}/activities`).set(agentA2.headers),
    ];
    for (const res of await Promise.all(calls)) expect(res.status).toBe(404);
  });

  it('admin-only endpoints refuse agents', async () => {
    const lead = await createLead(adminA, { assignedTo: agentA1.id });
    const del = await request(app).delete(`/api/v1/leads/${lead.id}`).set(agentA1.headers);
    expect(del.status).toBe(403);
    const assign = await request(app)
      .post('/api/v1/leads/assign')
      .set(agentA1.headers)
      .send({ leadIds: [lead.id], agentId: agentA1.id });
    expect(assign.status).toBe(403);
  });
});

describe('status changes', () => {
  it('enforces the lifecycle (INVALID_STATUS_TRANSITION)', async () => {
    const lead = await createLead(adminA, { assignedTo: agentA1.id });
    const skip = await setStatus(agentA1, lead.id, { status: 'qualified' });
    expect(skip.status).toBe(400);
    expect(errorOf(skip).code).toBe('INVALID_STATUS_TRANSITION');
    const ok = await setStatus(agentA1, lead.id, { status: 'contacted' });
    expect(ok.status).toBe(200);
    expect(dataOf<LeadBody>(ok).firstContactAt).not.toBeNull();
  });

  it('Lost needs a reason from the business list (LOST_REASON_REQUIRED)', async () => {
    const lead = await createLead(adminA, { assignedTo: agentA1.id });
    await setStatus(agentA1, lead.id, { status: 'contacted' });
    const missing = await setStatus(agentA1, lead.id, { status: 'lost' });
    expect(errorOf(missing).code).toBe('LOST_REASON_REQUIRED');
    const unknown = await setStatus(agentA1, lead.id, { status: 'lost', lostReason: 'Aliens' });
    expect(errorOf(unknown).fields).toHaveProperty('lostReason');
    const ok = await setStatus(agentA1, lead.id, { status: 'lost', lostReason: 'price' });
    expect(dataOf<LeadBody>(ok)).toMatchObject({ status: 'lost', lostReason: 'Price' });
  });

  it('Won needs a deal value in paise (WON_VALUE_REQUIRED)', async () => {
    const lead = await createLead(adminA, { assignedTo: agentA1.id });
    await setStatus(agentA1, lead.id, { status: 'contacted' });
    const missing = await setStatus(agentA1, lead.id, { status: 'won' });
    expect(errorOf(missing).code).toBe('WON_VALUE_REQUIRED');
    const fractional = await setStatus(agentA1, lead.id, { status: 'won', wonValue: 10.5 });
    expect(errorOf(fractional).code).toBe('VALIDATION_ERROR');
    const ok = await setStatus(agentA1, lead.id, { status: 'won', wonValue: 2_500_000 });
    expect(dataOf<LeadBody>(ok)).toMatchObject({ status: 'won', wonValue: 2_500_000 });
  });

  it('only an admin can reopen a closed lead, and the reopen is logged', async () => {
    const lead = await createLead(adminA, { assignedTo: agentA1.id });
    await setStatus(agentA1, lead.id, { status: 'contacted' });
    await setStatus(agentA1, lead.id, { status: 'lost', lostReason: 'Other' });
    const stored = await inTenant(tenantA, () => Lead.findById(lead.id));
    expect(stored?.closedAt).toBeInstanceOf(Date);
    const byAgent = await setStatus(agentA1, lead.id, { status: 'contacted' });
    expect(errorOf(byAgent).code).toBe('INVALID_STATUS_TRANSITION');
    const byAdmin = await setStatus(adminA, lead.id, { status: 'contacted' });
    expect(dataOf<LeadBody>(byAdmin)).toMatchObject({
      status: 'contacted',
      lostReason: null,
      closedAt: null,
    });
    const reopen = await inTenant(tenantA, () =>
      Activity.findOne({ leadId: lead.id, 'payload.reopened': true }),
    );
    expect(reopen).not.toBeNull();
  });
});

describe('activities', () => {
  it('the first logged call moves New → Contacted and sets firstContactAt', async () => {
    const lead = await createLead(adminA, { assignedTo: agentA1.id });
    const res = await request(app)
      .post(`/api/v1/leads/${lead.id}/activities`)
      .set(agentA1.headers)
      .send({ type: 'call', outcome: 'interested', note: 'Wants a visit' });
    expect(res.status).toBe(201);
    const data = dataOf<{ activity: { type: string }; lead: LeadBody }>(res);
    expect(data.activity.type).toBe('call');
    expect(data.lead.status).toBe('contacted');
    expect(data.lead.firstContactAt).not.toBeNull();

    const timeline = await request(app)
      .get(`/api/v1/leads/${lead.id}/activities`)
      .set(agentA1.headers);
    const types = dataOf<{ type: string; actor: { name: string } | null }[]>(timeline).map(
      (a) => a.type,
    );
    expect(types).toEqual(['status_changed', 'call', 'created']); // newest first
  });

  it('a note does not change the status', async () => {
    const lead = await createLead(adminA, { assignedTo: agentA1.id });
    const res = await request(app)
      .post(`/api/v1/leads/${lead.id}/activities`)
      .set(agentA1.headers)
      .send({ type: 'note', note: 'Prefers evenings' });
    expect(dataOf<{ lead: LeadBody }>(res).lead.status).toBe('new');
    const tooLong = await request(app)
      .post(`/api/v1/leads/${lead.id}/activities`)
      .set(agentA1.headers)
      .send({ type: 'note', note: 'x'.repeat(2001) });
    expect(tooLong.status).toBe(400);
    const noOutcome = await request(app)
      .post(`/api/v1/leads/${lead.id}/activities`)
      .set(agentA1.headers)
      .send({ type: 'call' });
    expect(noOutcome.status).toBe(400);
  });

  it('pages the timeline with a cursor', async () => {
    const lead = await createLead(adminA, { assignedTo: agentA1.id });
    for (const note of ['one', 'two', 'three']) {
      await request(app)
        .post(`/api/v1/leads/${lead.id}/activities`)
        .set(agentA1.headers)
        .send({ type: 'note', note });
    }
    const first = await request(app)
      .get(`/api/v1/leads/${lead.id}/activities?limit=2`)
      .set(agentA1.headers);
    const { nextCursor } = paginationOf(first) as { nextCursor: string | null };
    expect(nextCursor).not.toBeNull();
    const second = await request(app)
      .get(`/api/v1/leads/${lead.id}/activities?limit=2&cursor=${String(nextCursor)}`)
      .set(agentA1.headers);
    const notes = [
      ...dataOf<{ payload: { note?: string } }[]>(first),
      ...dataOf<{ payload: { note?: string } }[]>(second),
    ].map((a) => a.payload.note ?? 'created');
    expect(notes).toEqual(['three', 'two', 'one', 'created']);
    expect(paginationOf(second).nextCursor).toBeNull();
  });

  it('activities are append-only', async () => {
    const lead = await createLead(adminA);
    await expect(
      inTenant(tenantA, () => Activity.updateOne({ leadId: lead.id }, { type: 'note' })),
    ).rejects.toThrow(/append-only/);
  });
});

describe('latest note on the lead', () => {
  interface NoteLead extends LeadBody {
    lastNote: { text: string; by: { id: string; name: string } | null; at: string } | null;
  }
  const addNote = (as: TestUser, id: string, note: string) =>
    request(app)
      .post(`/api/v1/leads/${id}/activities`)
      .set(as.headers)
      .send({ type: 'note', note });
  const listIds = async (as: TestUser, query: string) =>
    dataOf<NoteLead[]>(await request(app).get(`/api/v1/leads?${query}`).set(as.headers)).map(
      (l) => l.id,
    );

  it('keeps a one-line preview with who wrote it, from notes, calls and status changes', async () => {
    const lead = await createLead(adminA, { assignedTo: agentA1.id });
    const fresh = await request(app).get(`/api/v1/leads/${lead.id}`).set(adminA.headers);
    expect(dataOf<NoteLead>(fresh).lastNote).toBeNull();

    await addNote(agentA1, lead.id, '  Wants a\n\n2BHK   near the metro  ');
    const afterNote = dataOf<NoteLead>(
      await request(app).get(`/api/v1/leads/${lead.id}`).set(adminA.headers),
    );
    expect(afterNote.lastNote).toMatchObject({
      text: 'Wants a 2BHK near the metro',
      by: { id: agentA1.id },
    });

    const call = await request(app)
      .post(`/api/v1/leads/${lead.id}/activities`)
      .set(agentA1.headers)
      .send({ type: 'call', outcome: 'call_back_later', note: 'Call after 6pm' });
    expect(dataOf<{ lead: NoteLead }>(call).lead.lastNote?.text).toBe('Call after 6pm');

    // A call without a note leaves the last note alone.
    await request(app)
      .post(`/api/v1/leads/${lead.id}/activities`)
      .set(agentA1.headers)
      .send({ type: 'call', outcome: 'busy' });
    const status = await setStatus(agentA1, lead.id, { status: 'qualified' });
    expect(dataOf<NoteLead>(status).lastNote?.text).toBe('Call after 6pm');

    const withNote = await setStatus(agentA1, lead.id, {
      status: 'lost',
      lostReason: 'Price',
      note: 'Budget too low',
    });
    expect(dataOf<NoteLead>(withNote).lastNote?.text).toBe('Budget too low');
  });

  it('cuts a long note at a word with an ellipsis; history keeps the full note', async () => {
    const lead = await createLead(adminA, { assignedTo: agentA1.id });
    const long = `${'word '.repeat(60)}end`;
    const res = await addNote(agentA1, lead.id, long);
    const preview = dataOf<{ lead: NoteLead }>(res).lead.lastNote?.text ?? '';
    expect(preview.length).toBeLessThanOrEqual(140);
    expect(preview.endsWith('word…')).toBe(true);
    const timeline = await request(app)
      .get(`/api/v1/leads/${lead.id}/activities`)
      .set(adminA.headers);
    expect(dataOf<{ payload: { note?: string } }[]>(timeline)[0]?.payload.note).toBe(long);
  });

  it('the recentNote filter lists leads noted in the last 24 hours, newest note first', async () => {
    const older = await createLead(adminA, { assignedTo: agentA1.id });
    const newer = await createLead(adminA, { assignedTo: agentA2.id });
    const stale = await createLead(adminA, { assignedTo: agentA1.id });
    const none = await createLead(adminA, { assignedTo: agentA1.id });
    await addNote(agentA1, older.id, 'First');
    await addNote(agentA2, newer.id, 'Second');
    await addNote(agentA1, stale.id, 'Old news');
    await inTenant(tenantA, () =>
      Lead.updateOne(
        { _id: stale.id },
        { $set: { 'lastNote.at': new Date(Date.now() - 25 * 3_600_000) } },
      ),
    );

    const ids = await listIds(adminA, 'recentNote=true&sort=latestNote&limit=100');
    expect(ids.indexOf(newer.id)).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf(newer.id)).toBeLessThan(ids.indexOf(older.id));
    expect(ids).not.toContain(stale.id);
    expect(ids).not.toContain(none.id);

    // Agents only ever see their own leads, filter or not.
    const agentIds = await listIds(agentA1, 'recentNote=true&limit=100');
    expect(agentIds).toContain(older.id);
    expect(agentIds).not.toContain(newer.id);

    // Other businesses see none of it.
    expect(await listIds(adminB, 'recentNote=true&limit=100')).toEqual([]);

    const bad = await request(app).get('/api/v1/leads?recentNote=yes').set(adminA.headers);
    expect(bad.status).toBe(400);
  });

  it('erasing a lead clears its note preview', async () => {
    const lead = await createLead(adminA, { assignedTo: agentA1.id });
    await addNote(agentA1, lead.id, 'Lives at 12 MG Road');
    const erased = await request(app).post(`/api/v1/leads/${lead.id}/erase`).set(adminA.headers);
    expect(erased.status).toBe(200);
    expect(dataOf<NoteLead>(erased).lastNote).toBeNull();
  });
});

describe('editing and deleting notes', () => {
  interface NoteActivity {
    id: string;
    type: string;
    payload: { note?: string; noteEditedAt?: string; noteDeletedAt?: string };
    noteDeletedBy: { id: string; name: string } | null;
  }
  interface NoteResult {
    activity: NoteActivity;
    lead: { lastNote: { text: string } | null };
  }
  const addNote = async (as: TestUser, leadId: string, note: string) => {
    const res = await request(app)
      .post(`/api/v1/leads/${leadId}/activities`)
      .set(as.headers)
      .send({ type: 'note', note });
    return dataOf<{ activity: NoteActivity }>(res).activity.id;
  };
  const noteUrl = (leadId: string, activityId: string) =>
    `/api/v1/leads/${leadId}/activities/${activityId}/note`;
  const edit = (as: TestUser, leadId: string, activityId: string, note: string) =>
    request(app).patch(noteUrl(leadId, activityId)).set(as.headers).send({ note });
  const remove = (as: TestUser, leadId: string, activityId: string) =>
    request(app).delete(noteUrl(leadId, activityId)).set(as.headers);
  /** Moves a note's timestamp into the past (the model itself refuses updates). */
  const age = (activityId: string, minutes: number) =>
    Activity.collection.updateOne(
      { _id: new Types.ObjectId(activityId) },
      { $set: { createdAt: new Date(Date.now() - minutes * 60_000) } },
    );

  it('the author edits their note in the first 15 minutes; it is marked edited and audited', async () => {
    const lead = await createLead(adminA, { assignedTo: agentA1.id });
    const noteId = await addNote(agentA1, lead.id, 'Wants 2BHK');
    const res = await edit(agentA1, lead.id, noteId, '  Wants 3BHK  ');
    expect(res.status).toBe(200);
    const data = dataOf<NoteResult>(res);
    expect(data.activity.payload.note).toBe('Wants 3BHK');
    expect(data.activity.payload.noteEditedAt).toBeDefined();
    expect(data.lead.lastNote?.text).toBe('Wants 3BHK');

    const audit = await inTenant(tenantA, () =>
      AuditLog.findOne({ action: 'lead.note_edit', 'meta.activityId': noteId }),
    );
    expect(audit?.actorId?.toString()).toBe(agentA1.id);
    expect(JSON.stringify(audit?.meta)).not.toContain('3BHK'); // ids only

    const empty = await edit(agentA1, lead.id, noteId, '   ');
    expect(errorOf(empty).code).toBe('VALIDATION_ERROR');
  });

  it("nobody edits someone else's note or an old one (NOTE_LOCKED), admins included", async () => {
    const lead = await createLead(adminA, { assignedTo: agentA1.id });
    const noteId = await addNote(agentA1, lead.id, 'Original');
    expect(errorOf(await edit(adminA, lead.id, noteId, 'Changed')).code).toBe('NOTE_LOCKED');
    await age(noteId, 16);
    expect(errorOf(await edit(agentA1, lead.id, noteId, 'Late')).code).toBe('NOTE_LOCKED');
    expect(errorOf(await remove(agentA1, lead.id, noteId)).code).toBe('NOTE_LOCKED');
  });

  it('the author deletes in the window; admins delete any note any time; the text is gone', async () => {
    const lead = await createLead(adminA, { assignedTo: agentA1.id });
    const first = await addNote(agentA1, lead.id, 'First note');
    const second = await addNote(agentA1, lead.id, 'Second note, personal details');
    await age(second, 60 * 24 * 3);

    // Admin removes the old note: the preview falls back to the newest remaining note.
    const byAdmin = await remove(adminA, lead.id, second);
    expect(byAdmin.status).toBe(200);
    const data = dataOf<NoteResult>(byAdmin);
    expect(data.activity.payload.note).toBeUndefined();
    expect(data.activity.noteDeletedBy).toMatchObject({ id: adminA.id });
    expect(data.lead.lastNote?.text).toBe('First note');
    const raw = await Activity.collection.findOne({ _id: new Types.ObjectId(second) });
    expect(JSON.stringify(raw)).not.toContain('personal details');

    // The author deletes theirs within 15 minutes: no notes left, so no preview.
    const byAuthor = await remove(agentA1, lead.id, first);
    expect(dataOf<NoteResult>(byAuthor).lead.lastNote).toBeNull();

    // The entries stay in the history; deleting again is a 404.
    const timeline = await request(app)
      .get(`/api/v1/leads/${lead.id}/activities`)
      .set(adminA.headers);
    const notes = dataOf<NoteActivity[]>(timeline).filter((a) => a.type === 'note');
    expect(notes).toHaveLength(2);
    expect(notes.every((a) => a.noteDeletedBy !== null)).toBe(true);
    expect((await remove(adminA, lead.id, first)).status).toBe(404);
    expect(
      await inTenant(tenantA, () => AuditLog.countDocuments({ action: 'lead.note_delete' })),
    ).toBeGreaterThanOrEqual(2);
  });

  it('removes only the note on a call, keeping the call itself', async () => {
    const lead = await createLead(adminA, { assignedTo: agentA1.id });
    const res = await request(app)
      .post(`/api/v1/leads/${lead.id}/activities`)
      .set(agentA1.headers)
      .send({ type: 'call', outcome: 'interested', note: 'Call note' });
    const callId = dataOf<{ activity: NoteActivity }>(res).activity.id;
    const removed = dataOf<NoteResult>(await remove(agentA1, lead.id, callId));
    expect(removed.activity).toMatchObject({ type: 'call', payload: { outcome: 'interested' } });
    expect(removed.activity.payload.note).toBeUndefined();
  });

  it('404s for entries without a note, other agents and other businesses', async () => {
    const lead = await createLead(adminA, { assignedTo: agentA1.id });
    const noteId = await addNote(agentA1, lead.id, 'Mine');
    const created = await inTenant(tenantA, () =>
      Activity.findOne({ leadId: lead.id, type: 'created' }),
    );
    expect((await remove(adminA, lead.id, String(created?._id))).status).toBe(404);
    expect((await remove(agentA2, lead.id, noteId)).status).toBe(404);
    expect((await remove(adminB, lead.id, noteId)).status).toBe(404);
    // An id from another lead does not reach this one.
    const other = await createLead(adminA, { assignedTo: agentA1.id });
    expect((await remove(agentA1, other.id, noteId)).status).toBe(404);
    expect((await edit(agentA1, lead.id, 'not-an-id', 'x')).status).toBe(400);
  });
});

describe('edit, delete and bulk assign', () => {
  it('agents edit contact details of their own leads; duplicates are refused', async () => {
    const lead = await createLead(agentA1, { city: 'Pune' });
    const other = await createLead(agentA1);
    const ok = await request(app)
      .patch(`/api/v1/leads/${lead.id}`)
      .set(agentA1.headers)
      .send({ city: 'Mumbai', doNotCall: true });
    expect(dataOf(ok)).toMatchObject({ city: 'Mumbai', doNotCall: true });
    const dup = await request(app)
      .patch(`/api/v1/leads/${lead.id}`)
      .set(agentA1.headers)
      .send({ phone: other.phoneE164 });
    expect(errorOf(dup).code).toBe('DUPLICATE_LEAD');
  });

  it('admin soft-deletes: the lead disappears but is kept', async () => {
    const lead = await createLead(adminA);
    const res = await request(app).delete(`/api/v1/leads/${lead.id}`).set(adminA.headers);
    expect(res.status).toBe(200);
    const gone = await request(app).get(`/api/v1/leads/${lead.id}`).set(adminA.headers);
    expect(gone.status).toBe(404);
    const kept = await inTenant(tenantA, () => Lead.findById(lead.id));
    expect(kept?.isDeleted).toBe(true);
    // a deleted lead no longer blocks the same phone
    const again = await request(app)
      .post('/api/v1/leads')
      .set(adminA.headers)
      .send({ name: 'Back', phone: lead.phoneE164 });
    expect(again.status).toBe(201);
  });

  it('bulk assigns to an active agent and logs assigned / reassigned', async () => {
    const fresh = await createLead(adminA);
    const moving = await createLead(adminA, { assignedTo: agentA1.id });
    const already = await createLead(adminA, { assignedTo: agentA2.id });
    const res = await request(app)
      .post('/api/v1/leads/assign')
      .set(adminA.headers)
      .send({ leadIds: [fresh.id, moving.id, already.id], agentId: agentA2.id });
    expect(res.status).toBe(200);
    expect(dataOf(res)).toMatchObject({ assigned: 2, unchanged: 1, notFound: 0 });
    const types = await inTenant(tenantA, () =>
      Activity.find({
        leadId: { $in: [fresh.id, moving.id] },
        type: { $in: ['assigned', 'reassigned'] },
      }),
    );
    expect(types.map((a) => a.type).sort()).toEqual(['assigned', 'reassigned']);

    const toOtherBusiness = await request(app)
      .post('/api/v1/leads/assign')
      .set(adminA.headers)
      .send({ leadIds: [fresh.id], agentId: agentB.id });
    expect(toOtherBusiness.status).toBe(400);
  });
});

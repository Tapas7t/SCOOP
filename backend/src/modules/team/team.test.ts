import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  dataOf,
  errorOf,
  inTenant,
  makeMember,
  makeTenant,
  paginationOf,
  startSession,
  type TestUser,
  tokenFor,
} from '../../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp, tokenFromMail } from '../../test/testApp.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { Session } from '../auth/session.model.js';
import { Activity } from '../leads/activity.model.js';
import { Lead } from '../leads/lead.model.js';
import { Notification } from '../notifications/notification.model.js';
import type { TenantDocument } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';

const { app, mails } = createTestApp();

let tenantA: TenantDocument;
let tenantB: TenantDocument;
let adminA: TestUser;
let agentA1: TestUser;
let agentA2: TestUser;
let adminB: TestUser;
let agentB: TestUser;
let counter = 0;

const unique = (prefix: string) => `${prefix}${String(++counter)}@team.example`;

beforeAll(async () => {
  await startMemoryMongo();
  tenantA = await makeTenant('Team A');
  tenantB = await makeTenant('Team B');
  adminA = await makeMember(tenantA, 'admin@a.example', 'admin');
  agentA1 = await makeMember(tenantA, 'agent1@a.example', 'agent');
  agentA2 = await makeMember(tenantA, 'agent2@a.example', 'agent');
  adminB = await makeMember(tenantB, 'admin@b.example', 'admin');
  agentB = await makeMember(tenantB, 'agent@b.example', 'agent');
}, 180_000);

afterAll(async () => {
  await stopMemoryMongo();
});

beforeEach(() => {
  mails.length = 0;
});

describe('GET /team', () => {
  it('lists only the caller’s business, paginated, with open-lead counts', async () => {
    await inTenant(tenantA, () =>
      Lead.create({ name: 'Open lead', phoneE164: '+919800000001', assignedTo: agentA1.user._id }),
    );
    const res = await request(app).get('/api/v1/team?limit=2').set(adminA.headers);
    expect(res.status).toBe(200);
    expect(paginationOf(res)).toMatchObject({ page: 1, limit: 2 });
    const all = await request(app).get('/api/v1/team?limit=100').set(adminA.headers);
    const members = dataOf<{ id: string; email: string; openLeads: number }[]>(all);
    expect(members.map((m) => m.email)).not.toContain('admin@b.example');
    expect(members.find((m) => m.id === agentA1.id)?.openLeads).toBe(1);
  });

  it('filters by role and refuses agents', async () => {
    const res = await request(app).get('/api/v1/team?role=agent').set(adminA.headers);
    expect(dataOf<{ role: string }[]>(res).every((m) => m.role === 'agent')).toBe(true);
    const asAgent = await request(app).get('/api/v1/team').set(agentA1.headers);
    expect(asAgent.status).toBe(403);
    expect(errorOf(asAgent).code).toBe('FORBIDDEN');
  });
});

describe('POST /team/invites', () => {
  it('creates an invited user and emails a working invite link', async () => {
    const email = unique('new-agent');
    const res = await request(app)
      .post('/api/v1/team/invites')
      .set(adminA.headers)
      .send({ email, name: 'New Agent', role: 'agent' });
    expect(res.status).toBe(201);
    expect(dataOf<{ member: { status: string } }>(res).member.status).toBe('invited');
    const accepted = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: tokenFromMail(mails.at(-1)), name: 'New Agent', password: 'Agent-pass-1' });
    expect(accepted.status).toBe(200);
    const audit = await inTenant(tenantA, () => AuditLog.findOne({ action: 'user.invite' }));
    expect(audit).not.toBeNull();
  });

  it('resends to an already-invited user, and refuses an email used anywhere else', async () => {
    const email = unique('pending');
    const body = { email, name: 'Pending', role: 'agent' };
    await request(app).post('/api/v1/team/invites').set(adminA.headers).send(body);
    const again = await request(app).post('/api/v1/team/invites').set(adminA.headers).send(body);
    expect(again.status).toBe(200);
    expect(dataOf<{ resent: boolean }>(again).resent).toBe(true);

    const fromB = await request(app).post('/api/v1/team/invites').set(adminB.headers).send(body);
    expect(fromB.status).toBe(409);
    const taken = await request(app)
      .post('/api/v1/team/invites')
      .set(adminA.headers)
      .send({ email: 'agent1@a.example', name: 'X', role: 'agent' });
    expect(taken.status).toBe(409);
    expect(errorOf(taken).code).toBe('CONFLICT');
  });
});

describe('GET /team/:id and /team/:id/activity (Agent page)', () => {
  it('returns one member with their open-lead count; 404 across businesses', async () => {
    const res = await request(app).get(`/api/v1/team/${agentA2.id}`).set(adminA.headers);
    expect(res.status).toBe(200);
    expect(dataOf<{ id: string; role: string; openLeads: number }>(res)).toMatchObject({
      id: agentA2.id,
      role: 'agent',
      openLeads: 0,
    });
    const other = await request(app).get(`/api/v1/team/${agentB.id}`).set(adminA.headers);
    expect(other.status).toBe(404);
    const byAgent = await request(app).get(`/api/v1/team/${agentA2.id}`).set(agentA1.headers);
    expect(byAgent.status).toBe(403);
  });

  it('lists what the member did most recently, with the lead name', async () => {
    const lead = await inTenant(tenantA, () =>
      Lead.create({ name: 'Activity lead', phoneE164: '+919800000777' }),
    );
    await inTenant(tenantA, async () => {
      await Activity.create({
        leadId: lead._id,
        actorId: agentA2.user._id,
        type: 'call',
        payload: { outcome: 'busy' },
      });
      await Activity.create({
        leadId: lead._id,
        actorId: agentA2.user._id,
        type: 'note',
        payload: { note: 'Second' },
      });
      // Someone else's activity is not theirs.
      await Activity.create({ leadId: lead._id, actorId: adminA.user._id, type: 'note' });
    });
    // Another business's activity naming this agent is never shown.
    await inTenant(tenantB, () =>
      Activity.create({ leadId: lead._id, actorId: agentA2.user._id, type: 'note' }),
    );

    const res = await request(app)
      .get(`/api/v1/team/${agentA2.id}/activity?limit=5`)
      .set(adminA.headers);
    expect(res.status).toBe(200);
    const rows = dataOf<{ type: string; lead: { id: string; name: string } | null }[]>(res);
    expect(rows.map((r) => r.type)).toEqual(['note', 'call']);
    expect(rows[0]?.lead).toMatchObject({ id: lead.id, name: 'Activity lead', deleted: false });
    const tooMany = await request(app)
      .get(`/api/v1/team/${agentA2.id}/activity?limit=500`)
      .set(adminA.headers);
    expect(tooMany.status).toBe(400);
  });
});

describe('PATCH /team/:id', () => {
  it('updates name, phone (normalised to E.164) and lead cap', async () => {
    const res = await request(app)
      .patch(`/api/v1/team/${agentA2.id}`)
      .set(adminA.headers)
      .send({ name: 'Agent Two', phone: '98765 43210', leadCap: 25 });
    expect(res.status).toBe(200);
    expect(dataOf(res)).toMatchObject({ name: 'Agent Two', phone: '+919876543210', leadCap: 25 });
  });

  it('rejects an invalid phone with a field error', async () => {
    const res = await request(app)
      .patch(`/api/v1/team/${agentA2.id}`)
      .set(adminA.headers)
      .send({ phone: '123' });
    expect(res.status).toBe(400);
    expect(errorOf(res).fields).toHaveProperty('phone');
  });

  it('returns 404 for a user of another business', async () => {
    const res = await request(app)
      .patch(`/api/v1/team/${agentB.id}`)
      .set(adminA.headers)
      .send({ name: 'Hijack' });
    expect(res.status).toBe(404);
    expect(errorOf(res).code).toBe('NOT_FOUND');
  });

  it('blocks demoting the last admin (CANNOT_SELF_DEMOTE)', async () => {
    const res = await request(app)
      .patch(`/api/v1/team/${adminB.id}`)
      .set(adminB.headers)
      .send({ role: 'agent' });
    expect(res.status).toBe(403);
    expect(errorOf(res).code).toBe('CANNOT_SELF_DEMOTE');
  });

  it('allows demoting an admin while another admin remains, effective immediately', async () => {
    const tenant = await makeTenant('Two admins');
    const first = await makeMember(tenant, unique('first-admin'), 'admin');
    const second = await makeMember(tenant, unique('second-admin'), 'admin');
    const res = await request(app)
      .patch(`/api/v1/team/${second.id}`)
      .set(first.headers)
      .send({ role: 'agent' });
    expect(res.status).toBe(200);
    // A role change ends the demoted admin's sessions, so their old token stops at once (M1)...
    const oldToken = await request(app).get('/api/v1/team').set(second.headers);
    expect(oldToken.status).toBe(401);
    expect(errorOf(oldToken).code).toBe('TOKEN_EXPIRED');
    // ...and once signed in again, they act with the agent role.
    const again = {
      Authorization: `Bearer ${tokenFor(second.user, await startSession(second.user))}`,
    };
    const asDemoted = await request(app).get('/api/v1/team').set(again);
    expect(asDemoted.status).toBe(403);
    // And now the remaining admin is the last one.
    const self = await request(app)
      .patch(`/api/v1/team/${first.id}`)
      .set(first.headers)
      .send({ role: 'agent' });
    expect(errorOf(self).code).toBe('CANNOT_SELF_DEMOTE');
  });
});

describe('POST /team/:id/deactivate', () => {
  it('hands open leads to the chosen agent and signs the user out at once', async () => {
    const leaving = await makeMember(tenantA, unique('leaving'), 'agent');
    const [open, closed] = await inTenant(tenantA, () =>
      Promise.all([
        Lead.create({ name: 'Open', phoneE164: '+919811111111', assignedTo: leaving.user._id }),
        Lead.create({
          name: 'Won',
          phoneE164: '+919811111112',
          status: 'won',
          wonValue: 5000,
          assignedTo: leaving.user._id,
        }),
      ]),
    );
    await inTenant(tenantA, () =>
      Session.create({
        userId: leaving.user._id,
        refreshTokenHash: `hash-${String(counter)}`,
        expiresAt: new Date(Date.now() + 60_000),
      }),
    );

    const res = await request(app)
      .post(`/api/v1/team/${leaving.id}/deactivate`)
      .set(adminA.headers)
      .send({ handover: agentA1.id });
    expect(res.status).toBe(200);
    expect(dataOf(res)).toMatchObject({ leadsMoved: 1, handover: { type: 'agent' } });

    const [openAfter, closedAfter, activity, sessions] = await inTenant(tenantA, () =>
      Promise.all([
        Lead.findById(open._id),
        Lead.findById(closed._id),
        Activity.findOne({ leadId: open._id, type: 'reassigned' }),
        Session.countDocuments({ userId: leaving.user._id }),
      ]),
    );
    expect(openAfter?.assignedTo?.toString()).toBe(agentA1.id);
    expect(closedAfter?.assignedTo?.toString()).toBe(leaving.id); // history stays
    expect(activity).not.toBeNull();
    expect(sessions).toBe(0);

    const blocked = await request(app).get('/api/v1/leads').set(leaving.headers);
    expect(blocked.status).toBe(401);
    expect(errorOf(blocked).code).toBe('TOKEN_INVALID');
  });

  it('"redistribute" shares open leads round-robin, skipping away agents', async () => {
    const tenant = await makeTenant('Redistribute Co');
    const admin = await makeMember(tenant, unique('rd-admin'), 'admin');
    const leaving = await makeMember(tenant, unique('rd-leaving'), 'agent');
    const one = await makeMember(tenant, unique('rd-one'), 'agent');
    const two = await makeMember(tenant, unique('rd-two'), 'agent');
    const away = await makeMember(tenant, unique('rd-away'), 'agent');
    await inTenant(tenant, () => User.updateOne({ _id: away.user._id }, { availability: 'away' }));
    const leads = await inTenant(tenant, () =>
      Lead.insertMany(
        [1, 2, 3, 4].map((n) => ({
          name: `Lead ${String(n)}`,
          phoneE164: `+91982222000${String(n)}`,
          assignedTo: leaving.user._id,
        })),
      ),
    );

    const res = await request(app)
      .post(`/api/v1/team/${leaving.id}/deactivate`)
      .set(admin.headers)
      .send({ handover: 'redistribute' });
    expect(res.status).toBe(200);
    expect(dataOf<{ leftUnassigned: number }>(res).leftUnassigned).toBe(0);

    const after = await inTenant(tenant, () =>
      Lead.find({ _id: { $in: leads.map((l) => l._id) } }),
    );
    const owners = after.map((l) => l.assignedTo?.toString());
    expect(owners.filter((o) => o === one.id)).toHaveLength(2);
    expect(owners.filter((o) => o === two.id)).toHaveLength(2);
    const activities = await inTenant(tenant, () =>
      Activity.find({ leadId: { $in: leads.map((l) => l._id) }, type: 'reassigned' }),
    );
    expect(activities).toHaveLength(4);
    expect(activities[0]?.payload).toMatchObject({
      reason: 'user_deactivated',
      method: 'round_robin',
    });
  });

  it('"redistribute" with no eligible agent leaves leads unassigned, flagged, admins notified', async () => {
    const tenant = await makeTenant('Nobody Free Co');
    const admin = await makeMember(tenant, unique('nf-admin'), 'admin');
    const leaving = await makeMember(tenant, unique('nf-leaving'), 'agent');
    const lead = await inTenant(tenant, () =>
      Lead.create({ name: 'Orphan', phoneE164: '+919822222222', assignedTo: leaving.user._id }),
    );
    const res = await request(app)
      .post(`/api/v1/team/${leaving.id}/deactivate`)
      .set(admin.headers)
      .send({ handover: 'redistribute' });
    expect(res.status).toBe(200);
    expect(dataOf<{ leftUnassigned: number }>(res).leftUnassigned).toBe(1);
    const after = await inTenant(tenant, () => Lead.findById(lead._id));
    expect(after?.assignedTo).toBeNull();
    expect(after?.flags?.needsAssignment).toBe(true);
    const notes = await inTenant(tenant, () => Notification.find({ userId: admin.user._id }));
    expect(notes.map((n) => n.type)).toEqual(['no_eligible_agent']);
  });

  it('refuses a handover agent from another business or the same user', async () => {
    const leaving = await makeMember(tenantA, unique('leaving'), 'agent');
    for (const handover of [agentB.id, leaving.id]) {
      const res = await request(app)
        .post(`/api/v1/team/${leaving.id}/deactivate`)
        .set(adminA.headers)
        .send({ handover });
      expect(res.status).toBe(400);
      expect(errorOf(res).fields).toHaveProperty('handover');
    }
  });

  it('returns 404 across businesses and blocks deactivating the last admin', async () => {
    const cross = await request(app)
      .post(`/api/v1/team/${agentB.id}/deactivate`)
      .set(adminA.headers)
      .send({ handover: 'redistribute' });
    expect(cross.status).toBe(404);

    const self = await request(app)
      .post(`/api/v1/team/${adminB.id}/deactivate`)
      .set(adminB.headers)
      .send({ handover: 'redistribute' });
    expect(self.status).toBe(403);
    expect(errorOf(self).code).toBe('CANNOT_SELF_DEMOTE');
    const stillActive = await inTenant(tenantB, () => User.findById(adminB.user._id));
    expect(stillActive?.status).toBe('active');
  });
});

describe('PATCH /users/me', () => {
  it('lets you change your own name and phone, audited with field names only', async () => {
    const res = await request(app)
      .patch('/api/v1/users/me')
      .set(agentA2.headers)
      .send({ name: '  Kiran Rao  ', phone: '98111 22233' });
    expect(res.status).toBe(200);
    expect(dataOf(res)).toEqual({ name: 'Kiran Rao', phone: '+919811122233' });
    const saved = await User.collection.findOne({ _id: agentA2.user._id });
    expect(saved).toMatchObject({ name: 'Kiran Rao', phone: '+919811122233' });

    const audit = await AuditLog.collection.findOne({ action: 'user.profile_update' });
    expect(audit?.meta).toEqual({ fields: ['name', 'phone'] });
    expect(JSON.stringify(audit)).not.toContain('98111');

    const cleared = await request(app)
      .patch('/api/v1/users/me')
      .set(agentA2.headers)
      .send({ phone: null });
    expect(dataOf(cleared)).toEqual({ name: 'Kiran Rao', phone: null });
  });

  it('refuses email, role, an empty body and a bad phone', async () => {
    for (const body of [
      { email: 'new@example.com' },
      { role: 'admin' },
      {},
      { name: '' },
      { phone: '12' },
    ]) {
      const res = await request(app).patch('/api/v1/users/me').set(agentA2.headers).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const user = await User.collection.findOne({ _id: agentA2.user._id });
    expect(user?.role).toBe('agent');
  });
});

describe('PATCH /users/me/availability', () => {
  it('lets a user switch between available and away', async () => {
    const away = await request(app)
      .patch('/api/v1/users/me/availability')
      .set(agentA2.headers)
      .send({ availability: 'away' });
    expect(away.status).toBe(200);
    expect(dataOf(away)).toEqual({ availability: 'away' });
    const bad = await request(app)
      .patch('/api/v1/users/me/availability')
      .set(agentA2.headers)
      .send({ availability: 'busy' });
    expect(bad.status).toBe(400);
  });
});

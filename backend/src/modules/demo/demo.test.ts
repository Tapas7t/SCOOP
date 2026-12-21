// Zero-cost deployment C8: the public demo. Demo accounts can't invite, change credentials,
// deactivate people or delete the business; the demo is capped; the nightly reset touches only
// businesses that pass every safety check; email never leaves for a demo address.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mongoose from 'mongoose';
import request from 'supertest';
import type express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runWithTenant, withoutTenantScope } from '../../db/tenantContext.js';
import {
  dataOf,
  errorOf,
  inTenant,
  makeMember,
  makeTenant,
  startSession,
  type TestUser,
  tokenFor,
} from '../../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp } from '../../test/testApp.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { hashPassword } from '../auth/password.js';
import { Session } from '../auth/session.model.js';
import { Lead } from '../leads/lead.model.js';
import { Notification } from '../notifications/notification.model.js';
import { Tenant, type TenantDocument } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import { DEMO_MAX_LEADS, demoBlocked } from './demoPolicy.js';
import { DEMO_BUSINESSES, resetDemoTenants } from './demoReset.js';
import { type DemoSeedResult, DemoSeedRefused, seedDemoBusinesses } from './demoSeed.js';
import { runResetDemoCli } from './resetDemoCli.js';

const uploadDir = join(tmpdir(), 'scoop-imports-demo-test');
const { app, mails } = createTestApp({
  imports: { maxBytes: 10 * 1024 * 1024, maxRows: 50_000, uploadDir },
});

let seeded: DemoSeedResult;
let demo: TenantDocument;
let demoAdmin: TestUser;
let demoAgent: TestUser;
let other: TenantDocument;
let otherAdmin: TestUser;
let phone = 9_812_000_000;

/** A signed-in fixture for an existing user (the demo users come from the seed). */
async function signedIn(tenant: TenantDocument, email: string): Promise<TestUser> {
  const user = await inTenant(tenant, () => User.findOne({ email }).orFail());
  const sessionId = await startSession(user);
  const token = tokenFor(user, sessionId);
  return { user, id: user.id, token, headers: { Authorization: `Bearer ${token}` }, sessionId };
}

function leadBody() {
  phone += 1;
  return { name: `Visitor lead ${String(phone)}`, phone: String(phone) };
}

function csv(rows: number): string {
  const lines = ['Name,Phone'];
  for (let i = 0; i < rows; i += 1)
    lines.push(`Imported ${String(i)},${String(9_600_000_000 + i)}`);
  return lines.join('\n');
}

beforeAll(async () => {
  await startMemoryMongo();
  seeded = await seedDemoBusinesses();
  demo = await Tenant.findById(seeded.tenantIds[0]).orFail();
  demoAdmin = await signedIn(demo, 'admin1@demo.invalid');
  demoAgent = await signedIn(demo, 'agent1@demo.invalid');
  other = await makeTenant('Real Business');
  otherAdmin = await makeMember(other, 'owner@real.example', 'admin');
  await makeMember(other, 'agent@real.example', 'agent');
});

afterAll(stopMemoryMongo);

describe('demo seed', () => {
  it('creates three demo businesses with three published admin/agent pairs', async () => {
    expect(seeded.tenantIds).toHaveLength(3);
    expect(seeded.credentials).toHaveLength(6);
    for (const c of seeded.credentials) {
      expect(c.email).toMatch(/@demo\.invalid$/);
      expect(c.password).toMatch(/^demo-[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
      expect(c.password).not.toBe('scoop-dev-password');
    }
    expect(new Set(seeded.credentials.map((c) => c.password)).size).toBe(6);
    const tenants = await Tenant.find({ _id: { $in: seeded.tenantIds } }).lean();
    expect(tenants.every((t) => t.demo && t.status === 'active')).toBe(true);
    const leads = await inTenant(demo, () => Lead.countDocuments());
    expect(leads).toBe(30);
  });

  it('a published login signs in with its generated password', async () => {
    const pair = seeded.credentials.find((c) => c.email === 'agent2@demo.invalid');
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: pair?.email, password: pair?.password });
    expect(res.status).toBe(200);
  });

  it('refuses to adopt a business that is not a demo', async () => {
    const slug = DEMO_BUSINESSES[2]?.slug ?? '';
    await Tenant.updateOne({ slug }, { $set: { demo: false } });
    try {
      await expect(seedDemoBusinesses()).rejects.toBeInstanceOf(DemoSeedRefused);
    } finally {
      await Tenant.updateOne({ slug }, { $set: { demo: true } });
    }
  });
});

describe('demo restrictions (403 DEMO_RESTRICTED)', () => {
  const refused = (res: request.Response, label = '') => {
    expect(res.status, `${label} ${JSON.stringify(res.body)}`).toBe(403);
    expect(errorOf(res).code, label).toBe('DEMO_RESTRICTED');
  };

  /** Every restricted action, as a demo visitor would send it (a valid request otherwise). */
  interface Op {
    name: string;
    method: 'get' | 'post' | 'patch' | 'delete';
    path: () => Promise<string> | string;
    body?: Record<string, unknown>;
    as: () => TestUser;
  }
  const OPS: Op[] = [
    {
      name: 'invite',
      method: 'post',
      path: () => '/api/v1/team/invites',
      body: { email: 'victim@example.com', name: 'Victim', role: 'agent' },
      as: () => demoAdmin,
    },
    {
      name: 'add member',
      method: 'post',
      path: () => '/api/v1/team/members',
      body: { name: 'New', phone: '9811111111', role: 'agent', password: 'temporary-pass-1' },
      as: () => demoAdmin,
    },
    ...[{ role: 'admin' }, { email: 'x@example.com' }, { phone: '9822222222' }, { name: 'X' }].map(
      (body): Op => ({
        name: `edit member ${Object.keys(body).join()}`,
        method: 'patch',
        path: () => `/api/v1/team/${demoAgent.id}`,
        body,
        as: () => demoAdmin,
      }),
    ),
    {
      name: 'deactivate',
      method: 'post',
      path: () => `/api/v1/team/${demoAgent.id}/deactivate`,
      body: { handover: 'redistribute' },
      as: () => demoAdmin,
    },
    {
      name: 'delete business',
      method: 'post',
      path: () => '/api/v1/settings/delete-business',
      body: { confirmName: DEMO_BUSINESSES[0]?.name },
      as: () => demoAdmin,
    },
    ...[() => demoAdmin, () => demoAgent].flatMap((as, i): Op[] => [
      {
        name: `change password #${String(i)}`,
        method: 'post',
        path: () => '/api/v1/auth/change-password',
        body: { currentPassword: 'whatever-it-is', newPassword: 'a-new-password-1' },
        as,
      },
      {
        name: `edit own profile #${String(i)}`,
        method: 'patch',
        path: () => '/api/v1/users/me',
        body: { name: 'Hacker' },
        as,
      },
      {
        name: `list sessions #${String(i)}`,
        method: 'get',
        path: () => '/api/v1/auth/sessions',
        as,
      },
    ]),
    {
      name: 'revoke a session',
      method: 'delete',
      path: async () => `/api/v1/auth/sessions/${await startSession(demoAgent.user)}`,
      as: () => demoAgent,
    },
  ];

  /** Other spellings Express routes to the same handler. Ids keep their case. */
  function spellings(path: string): string[] {
    const isId = (segment: string) => /^[0-9a-f]{24}$/.test(segment);
    const map = (f: (segment: string) => string) =>
      path
        .split('/')
        .map((seg) => (isId(seg) ? seg : f(seg)))
        .join('/');
    const upper = map((seg) => seg.toUpperCase());
    const mixed = map((seg) =>
      seg.replace(/[a-z]/gi, (c, i: number) => (i % 2 === 0 ? c.toUpperCase() : c.toLowerCase())),
    );
    const lastUpper = path.replace(/\/([a-z-]+)$/, (_m, last: string) => `/${last.toUpperCase()}`);
    return [path, `${path}/`, upper, `${upper}/`, mixed, lastUpper];
  }

  async function send(op: Op, path: string, user: TestUser) {
    const req = request(app)[op.method](path).set(user.headers);
    return op.body === undefined ? req : req.send(op.body);
  }

  it('refuses every restricted action, however the URL is spelled (case, trailing slash)', async () => {
    const agentBefore = await inTenant(demo, () => User.findById(demoAgent.id).orFail());
    let checked = 0;
    for (const op of OPS) {
      for (const path of spellings(await op.path())) {
        refused(await send(op, path, op.as()), `${op.name} ${op.method.toUpperCase()} ${path}`);
        checked += 1;
      }
    }
    expect(checked).toBe(OPS.length * 6);
    // Nothing happened: no email, the business, the agent and the sessions are as they were.
    expect(mails).toHaveLength(0);
    expect((await Tenant.findById(demo._id).orFail()).status).toBe('active');
    const agentAfter = await inTenant(demo, () => User.findById(demoAgent.id).orFail());
    expect(agentAfter.toJSON()).toMatchObject({
      role: agentBefore.role,
      name: agentBefore.name,
      email: agentBefore.email,
      phone: agentBefore.phone,
      status: 'active',
    });
    const live = await inTenant(demo, () =>
      Session.countDocuments({ _id: { $in: [demoAdmin.sessionId, demoAgent.sessionId] } }),
    );
    expect(live).toBe(2);
  });

  it('the same spellings reach the real routes in a real business (not demo-restricted)', async () => {
    const realAgent = await makeMember(other, `spelling.${String(phone)}@real.example`, 'agent');
    const asRealAdmin = (op: Op): Op => ({ ...op, as: () => otherAdmin });
    // Requests the real business may send without changing anything: invalid bodies stop at
    // validation (400), which is past the demo guard.
    const harmless: Record<string, { body?: Record<string, unknown>; path?: string }> = {
      invite: { body: { email: 'not-an-email' } },
      'add member': { body: { name: '' } },
      deactivate: {
        body: { handover: 'nonsense' },
        path: `/api/v1/team/${realAgent.id}/deactivate`,
      },
      'delete business': { body: {} },
    };
    for (const op of OPS.filter((o) => o.name in harmless)) {
      const variant = harmless[op.name];
      for (const path of spellings(variant?.path ?? (await op.path()))) {
        const res = await send({ ...asRealAdmin(op), body: variant?.body }, path, otherAdmin);
        expect(res.status, `${op.name} ${path}`).toBe(400);
        expect(errorOf(res).code, `${op.name} ${path}`).toBe('VALIDATION_ERROR');
      }
    }
    for (const path of spellings('/api/v1/auth/sessions')) {
      const res = await request(app).get(path).set(otherAdmin.headers);
      expect(res.status, path).toBe(200);
    }
    for (const path of spellings(`/api/v1/team/${realAgent.id}`)) {
      const res = await request(app).patch(path).set(otherAdmin.headers).send({ leadCap: 7 });
      expect(res.status, path).toBe(200);
    }
    expect((await Tenant.findById(other._id).orFail()).status).toBe('active');
  });

  it('ordinary demo work still works, including team changes that are not restricted', async () => {
    const cap = await request(app)
      .patch(`/api/v1/team/${demoAgent.id}`)
      .set(demoAdmin.headers)
      .send({ leadCap: 25 });
    expect(cap.status).toBe(200);
    const lead = await request(app).post('/api/v1/leads').set(demoAgent.headers).send(leadBody());
    expect(lead.status).toBe(201);
    expect((await request(app).get('/api/v1/leads').set(demoAdmin.headers)).status).toBe(200);
    const away = await request(app)
      .patch('/api/v1/users/me/availability')
      .set(demoAgent.headers)
      .send({ availability: 'away' });
    expect(away.status).toBe(200);
    await request(app)
      .patch('/api/v1/users/me/availability')
      .set(demoAgent.headers)
      .send({ availability: 'available' });
  });

  it('the same requests in a real business are not demo-restricted', async () => {
    const res = await request(app)
      .post('/api/v1/team/invites')
      .set(otherAdmin.headers)
      .send({ email: 'new.agent@real.example', name: 'New Agent', role: 'agent' });
    expect(res.status).toBe(201);
    expect(mails).toHaveLength(1);
  });

  it('a demo guard placed before tenantContext refuses everyone instead of letting a demo through', () => {
    const guard = demoBlocked('nope');
    const next = vi.fn();
    const call = (auth: unknown) => () => {
      void guard({ auth, body: {} } as never, {} as never, next);
    };
    expect(call(undefined)).toThrow(/after tenantContext/);
    expect(call({ userId: 'u', tenantId: 't', role: 'admin', sessionId: 's' })).toThrow(
      /after tenantContext/,
    );
    expect(next).not.toHaveBeenCalled();
  });
});

describe('shared demo sign-ins stay private (H1)', () => {
  it('a visitor cannot list, revoke or export another visitor’s sign-ins', async () => {
    const pair = seeded.credentials.find((c) => c.email === 'admin1@demo.invalid');
    // Visitor B signs in to the same published account from their own browser.
    const login = await request(app)
      .post('/api/v1/auth/login')
      .set('User-Agent', 'Visitor-B-Browser/1.0')
      .send({ email: pair?.email, password: pair?.password });
    expect(login.status).toBe(200);
    const visitorB = await inTenant(demo, () =>
      Session.findOne({ userAgent: 'Visitor-B-Browser/1.0' }).orFail(),
    );
    expect(visitorB.ip).not.toBeNull(); // stored for security, never shown to the demo

    // Visitor A (another sign-in of the same account).
    const list = await request(app).get('/api/v1/auth/sessions').set(demoAdmin.headers);
    expect(list.status).toBe(403);
    expect(JSON.stringify(list.body)).not.toContain('Visitor-B');

    const revoke = await request(app)
      .delete(`/api/v1/auth/sessions/${visitorB.id}`)
      .set(demoAdmin.headers);
    expect(revoke.status).toBe(403);
    expect(await inTenant(demo, () => Session.exists({ _id: visitorB._id }))).not.toBeNull();

    const exported = await request(app).get('/api/v1/users/me/export').set(demoAdmin.headers);
    expect(exported.status).toBe(200);
    expect(dataOf<{ sessions: unknown[] }>(exported).sessions).toEqual([]);
    const raw = JSON.stringify(exported.body);
    expect(raw).not.toContain('Visitor-B');
    expect(raw).not.toContain(visitorB.ip ?? 'no-ip');
    expect(raw).not.toMatch(/"(ip|userAgent)"/);
  });

  it('a real business keeps its session list, revocation and export', async () => {
    const extra = await startSession(otherAdmin.user);
    await inTenant(other, () =>
      Session.updateOne(
        { _id: extra },
        { $set: { userAgent: 'Owner-Laptop/2.0', ip: '203.0.113.9' } },
      ),
    );
    const list = await request(app).get('/api/v1/auth/sessions').set(otherAdmin.headers);
    expect(list.status).toBe(200);
    const sessions = dataOf<{ id: string; ip: string | null; userAgent: string | null }[]>(list);
    expect(sessions.find((s) => s.id === extra)).toMatchObject({
      ip: '203.0.113.9',
      userAgent: 'Owner-Laptop/2.0',
    });
    const exported = await request(app).get('/api/v1/users/me/export').set(otherAdmin.headers);
    expect(JSON.stringify(dataOf<{ sessions: unknown[] }>(exported).sessions)).toContain(
      'Owner-Laptop/2.0',
    );
    const revoke = await request(app)
      .delete(`/api/v1/auth/sessions/${extra}`)
      .set(otherAdmin.headers);
    expect(revoke.status).toBe(200);
    expect(await inTenant(other, () => Session.exists({ _id: extra }))).toBeNull();
  });
});

describe('shared demo exports leave out other visitors’ notifications', () => {
  it('a demo export has no notifications; a real business export keeps them', async () => {
    await inTenant(demo, () =>
      Notification.create({
        userId: demoAdmin.user._id,
        type: 'lead_assigned',
        title: 'Lead from Visitor-C: Asha Real-Customer',
      }),
    );
    await inTenant(other, () =>
      Notification.create({
        userId: otherAdmin.user._id,
        type: 'lead_assigned',
        title: 'Owner notification kept',
      }),
    );

    const demoExport = await request(app).get('/api/v1/users/me/export').set(demoAdmin.headers);
    expect(demoExport.status).toBe(200);
    const demoData = dataOf<{ notifications: unknown[]; sessions: unknown[]; profile: unknown }>(
      demoExport,
    );
    expect(demoData.notifications).toEqual([]);
    expect(demoData.sessions).toEqual([]);
    expect(demoData.profile).toMatchObject({ email: 'admin1@demo.invalid' });
    expect(JSON.stringify(demoExport.body)).not.toContain('Visitor-C');

    const realExport = await request(app).get('/api/v1/users/me/export').set(otherAdmin.headers);
    expect(realExport.status).toBe(200);
    const titles = dataOf<{ notifications: { title: string }[] }>(realExport).notifications.map(
      (n) => n.title,
    );
    expect(titles).toContain('Owner notification kept');
  });
});

describe('published demo logins cannot be locked (M1)', () => {
  const credential = () => {
    const pair = seeded.credentials.find((c) => c.email === 'admin3@demo.invalid');
    if (!pair) throw new Error('no admin3');
    return pair;
  };
  const login = (target: express.Express, email: string, password: string) =>
    request(target).post('/api/v1/auth/login').send({ email, password });
  const lockState = (email: string) =>
    withoutTenantScope('test: lock state', () =>
      User.findOne({ email }).select('+failedLogins +lockUntil').lean().orFail(),
    );

  it('repeated wrong passwords never lock the shared account; the right one still works', async () => {
    const { email, password } = credential();
    for (let i = 0; i < 12; i += 1) {
      const res = await login(app, email, 'wrong-password-123');
      expect(res.status).toBe(401);
      expect(errorOf(res).code).toBe('INVALID_CREDENTIALS');
    }
    const state = await lockState(email);
    expect(state.failedLogins).toBe(0);
    expect(state.lockUntil ?? null).toBeNull();
    expect((await login(app, email, password)).status).toBe(200);
  });

  it('concurrent wrong passwords never lock it either', async () => {
    const { email, password } = credential();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => login(app, email, 'wrong-password-123')),
    );
    expect(results.map((r) => errorOf(r).code)).toEqual(Array(20).fill('INVALID_CREDENTIALS'));
    expect((await login(app, email, password)).status).toBe(200);
  });

  it('a lock left over from before is ignored for a published demo login', async () => {
    const { email, password } = credential();
    await withoutTenantScope('test: set an old lock', () =>
      User.updateOne({ email }, { $set: { lockUntil: new Date(Date.now() + 3_600_000) } }),
    );
    expect((await login(app, email, password)).status).toBe(200);
  });

  it('guessing stays limited per IP', async () => {
    const limited = createTestApp({
      rateLimits: {
        apiPerMinute: 100_000,
        apiPerIpPerMinute: 100_000,
        authPerMinute: 3,
        refreshPerSessionPerMinute: 1_000,
        unknownRefreshPerMinute: 1_000,
        sessionTrafficPerIpPerMinute: 1_000,
      },
    }).app;
    const { email } = credential();
    const codes: (string | undefined)[] = [];
    for (let i = 0; i < 5; i += 1)
      codes.push(errorOf(await login(limited, email, 'guess-12345')).code);
    expect(codes).toEqual([
      'INVALID_CREDENTIALS',
      'INVALID_CREDENTIALS',
      'INVALID_CREDENTIALS',
      'RATE_LIMIT_EXCEEDED',
      'RATE_LIMIT_EXCEEDED',
    ]);
  });

  it('real accounts still lock after 5 failures, even with a demo-looking address', async () => {
    const realPassword = 'real-password-123';
    const hash = await hashPassword(realPassword);
    const real = await makeMember(other, `lock.me.${String(phone)}@real.example`, 'agent');
    // Not a demo business, so the address alone gives no exemption.
    const lookalike = await makeMember(other, `lookalike${String(phone)}@demo.invalid`, 'agent');
    for (const member of [real, lookalike]) {
      await inTenant(other, () =>
        User.updateOne({ _id: member.user._id }, { $set: { passwordHash: hash } }),
      );
      const email = member.user.email ?? '';
      const codes: (string | undefined)[] = [];
      for (let i = 0; i < 5; i += 1)
        codes.push(errorOf(await login(app, email, 'wrong-pass-1')).code);
      expect(codes.at(-1), email).toBe('ACCOUNT_LOCKED');
      const res = await login(app, email, realPassword);
      expect(res.status, email).toBe(423);
    }
  });
});

describe('demo caps', () => {
  it('refuses a lead past 2,000 and creates nothing', async () => {
    const before = await inTenant(demo, () => Lead.countDocuments());
    await Tenant.updateOne({ _id: demo._id }, { $set: { 'usage.leads': DEMO_MAX_LEADS } });
    try {
      const res = await request(app).post('/api/v1/leads').set(demoAgent.headers).send(leadBody());
      expect(res.status).toBe(400);
      expect(errorOf(res).code).toBe('DEMO_LIMIT');
      expect(await inTenant(demo, () => Lead.countDocuments())).toBe(before);
      expect((await Tenant.findById(demo._id).orFail()).usage?.leads).toBe(DEMO_MAX_LEADS);
    } finally {
      await Tenant.updateOne({ _id: demo._id }, { $set: { 'usage.leads': before } });
    }
  });

  it('concurrent creates cannot overshoot the cap', async () => {
    const before = await inTenant(demo, () => Lead.countDocuments());
    await Tenant.updateOne({ _id: demo._id }, { $set: { 'usage.leads': DEMO_MAX_LEADS - 2 } });
    try {
      const results = await Promise.all(
        Array.from({ length: 6 }, () =>
          request(app).post('/api/v1/leads').set(demoAgent.headers).send(leadBody()),
        ),
      );
      const created = results.filter((r) => r.status === 201).length;
      expect(created).toBeLessThanOrEqual(2);
      expect((await Tenant.findById(demo._id).orFail()).usage?.leads).toBeLessThanOrEqual(
        DEMO_MAX_LEADS,
      );
      expect(await inTenant(demo, () => Lead.countDocuments())).toBe(before + created);
    } finally {
      const count = await inTenant(demo, () => Lead.countDocuments({ isDeleted: false }));
      await Tenant.updateOne({ _id: demo._id }, { $set: { 'usage.leads': count } });
    }
  });

  it('a real business is not capped', async () => {
    await Tenant.updateOne({ _id: other._id }, { $set: { 'usage.leads': DEMO_MAX_LEADS } });
    const res = await request(app).post('/api/v1/leads').set(otherAdmin.headers).send(leadBody());
    expect(res.status).toBe(201);
  });

  it('refuses a demo import of more than 500 rows; 500 is fine', async () => {
    const tooMany = await request(app)
      .post('/api/v1/imports')
      .set(demoAdmin.headers)
      .attach('file', Buffer.from(csv(501)), 'leads.csv');
    expect(tooMany.status).toBe(400);
    expect(errorOf(tooMany).code).toBe('IMPORT_INVALID_FILE');
    const fine = await request(app)
      .post('/api/v1/imports')
      .set(demoAdmin.headers)
      .attach('file', Buffer.from(csv(500)), 'leads.csv');
    expect(fine.status).toBe(201);
    // A real business keeps the normal limit.
    const real = await request(app)
      .post('/api/v1/imports')
      .set(otherAdmin.headers)
      .attach('file', Buffer.from(csv(501)), 'leads.csv');
    expect(real.status).toBe(201);
  });

  it('an import that would pass the lead cap fails without passing it', async () => {
    const count = await inTenant(demo, () => Lead.countDocuments({ isDeleted: false }));
    await Tenant.updateOne({ _id: demo._id }, { $set: { 'usage.leads': DEMO_MAX_LEADS - 5 } });
    try {
      const up = await request(app)
        .post('/api/v1/imports')
        .set(demoAdmin.headers)
        .attach('file', Buffer.from(csv(20)), 'leads.csv');
      expect(up.status).toBe(201);
      const imp = dataOf<{ id: string; suggestedMapping: Record<string, string | null> }>(up);
      const confirm = await request(app)
        .post(`/api/v1/imports/${imp.id}/confirm`)
        .set(demoAdmin.headers)
        .send({ mapping: imp.suggestedMapping, duplicatePolicy: 'skip', distribution: 'none' });
      expect(confirm.status).toBe(202);
      let status = '';
      let error: string | null = null;
      for (let i = 0; i < 200 && status !== 'failed' && status !== 'completed'; i += 1) {
        const res = await request(app).get(`/api/v1/imports/${imp.id}`).set(demoAdmin.headers);
        ({ status, error } = dataOf<{ status: string; error: string | null }>(res));
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(status).toBe('failed');
      expect(error).toContain('2,000');
      expect((await Tenant.findById(demo._id).orFail()).usage?.leads).toBe(DEMO_MAX_LEADS - 5);
      expect(await inTenant(demo, () => Lead.countDocuments({ isDeleted: false }))).toBe(count);
    } finally {
      await Tenant.updateOne({ _id: demo._id }, { $set: { 'usage.leads': count } });
    }
  });
});

// Each reset rebuilds a business (about 150 documents); give it time on a busy test machine.
describe('demo reset', { timeout: 30_000 }, () => {
  /** Everything of the real business, to prove the reset never touches it. */
  async function snapshotOther(): Promise<string> {
    const db = mongoose.connection.db;
    if (!db) throw new Error('no database');
    const parts: unknown[] = [await Tenant.findById(other._id).lean()];
    for (const name of await db.listCollections().toArray()) {
      if (name.name === 'tenants') continue;
      parts.push(
        await db.collection(name.name).find({ tenantId: other._id }).sort({ _id: 1 }).toArray(),
      );
    }
    return JSON.stringify(parts);
  }

  it('a dry run counts and changes nothing', async () => {
    const before = await inTenant(demo, () => Lead.countDocuments());
    const [outcome] = await resetDemoTenants({ tenantIds: [demo.id], dryRun: true });
    expect(outcome?.result).toBe('would-reset');
    expect(outcome?.result === 'would-reset' && outcome.removed.leads).toBe(before);
    expect(await inTenant(demo, () => Lead.countDocuments())).toBe(before);
    expect((await Tenant.findById(demo._id).orFail()).demoResetAt).toBeNull();
  });

  it('restores the demo, signs everyone out and leaves other businesses untouched', async () => {
    // A visitor's changes: extra leads, settings, a locked-out agent.
    await request(app).post('/api/v1/leads').set(demoAgent.headers).send(leadBody());
    await Tenant.updateOne({ _id: demo._id }, { $set: { 'settings.staleDays': 60 } });
    await inTenant(demo, () =>
      User.updateOne(
        { _id: demoAgent.user._id },
        { $set: { failedLogins: 5, lockUntil: new Date(Date.now() + 900_000) } },
      ),
    );
    const otherBefore = await snapshotOther();

    const outcomes = await resetDemoTenants({ tenantIds: [demo.id] });
    expect(outcomes).toMatchObject([{ tenantId: demo.id, result: 'reset', leads: 30 }]);

    expect(await inTenant(demo, () => Lead.countDocuments())).toBe(30);
    expect(await inTenant(demo, () => Session.countDocuments())).toBe(0);
    const tenant = await Tenant.findById(demo._id).orFail();
    expect(tenant.settings?.staleDays).toBe(7);
    expect(tenant.usage?.leads).toBe(30);
    const agent = await inTenant(demo, () => User.findById(demoAgent.user._id).orFail());
    expect(agent.failedLogins).toBe(0);
    expect(agent.lockUntil).toBeNull();
    expect(agent.leadCap).toBeNull();
    // Revoked sessions end the access tokens at once (M1).
    expect((await request(app).get('/api/v1/leads').set(demoAdmin.headers)).status).toBe(401);
    // Published passwords still work.
    const pair = seeded.credentials.find((c) => c.email === 'admin1@demo.invalid');
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: pair?.email, password: pair?.password });
    expect(login.status).toBe(200);

    expect(await snapshotOther()).toBe(otherBefore);
    const audit = await inTenant(demo, () => AuditLog.findOne({ action: 'demo.reset' }));
    expect(audit?.actorType).toBe('system');

    demoAdmin = await signedIn(demo, 'admin1@demo.invalid');
    demoAgent = await signedIn(demo, 'agent1@demo.invalid');
  });

  it('runs at most once in 20 hours unless forced; two servers never both reset', async () => {
    expect(await resetDemoTenants({ tenantIds: [demo.id] })).toMatchObject([{ result: 'not-due' }]);
    const later = new Date(Date.now() + 21 * 3_600_000);
    const both = await Promise.all([
      resetDemoTenants({ tenantIds: [demo.id], now: later }),
      resetDemoTenants({ tenantIds: [demo.id], now: later }),
    ]);
    const results = both
      .flat()
      .map((o) => o.result)
      .sort();
    expect(results).toEqual(['not-due', 'reset']);
    expect(await resetDemoTenants({ tenantIds: [demo.id], force: true })).toMatchObject([
      { result: 'reset' },
    ]);
  });

  it('refuses a business that is not marked demo, even when listed, and changes nothing', async () => {
    const before = await snapshotOther();
    expect(await resetDemoTenants({ tenantIds: [other.id], force: true })).toMatchObject([
      { result: 'refused', reason: 'not marked demo in the database' },
    ]);
    expect(await snapshotOther()).toBe(before);
  });

  it('refuses a demo business holding a non-demo address, and an unknown id', async () => {
    const second = await Tenant.findById(seeded.tenantIds[1]).orFail();
    const intruder = await runWithTenant(
      { tenantId: second.id, userId: null, role: 'system' },
      () => User.create({ name: 'Real Person', email: 'real.person@example.com', role: 'agent' }),
    );
    try {
      const leadsBefore = await inTenant(second, () => Lead.countDocuments());
      expect(await resetDemoTenants({ tenantIds: [second.id], force: true })).toMatchObject([
        { result: 'refused', reason: 'has a user without a demo address' },
      ]);
      expect(await inTenant(second, () => Lead.countDocuments())).toBe(leadsBefore);
    } finally {
      await inTenant(second, () => User.deleteOne({ _id: intruder._id }));
    }
    expect(
      await resetDemoTenants({ tenantIds: [new mongoose.Types.ObjectId().toString()] }),
    ).toMatchObject([{ result: 'refused', reason: 'not found' }]);
  });

  it('does nothing without configured ids', async () => {
    expect(await resetDemoTenants({ tenantIds: [] })).toEqual([]);
  });

  it('db:reset-demo changes nothing without --yes, and resets with it', async () => {
    const extra = await request(app).post('/api/v1/leads').set(demoAdmin.headers).send(leadBody());
    // demoAdmin's session may be gone after earlier resets: sign in afresh if so.
    const admin = extra.status === 201 ? demoAdmin : await signedIn(demo, 'admin1@demo.invalid');
    if (extra.status !== 201) {
      expect(
        (await request(app).post('/api/v1/leads').set(admin.headers).send(leadBody())).status,
      ).toBe(201);
    }
    const before = await inTenant(demo, () => Lead.countDocuments());
    const printed: string[] = [];
    const deps = {
      loadEnv: () => ({ tenantIds: [demo.id] }),
      connect: () => Promise.resolve(), // the test database is already connected
      disconnect: () => Promise.resolve(),
      reset: resetDemoTenants,
      print: (line: string) => {
        printed.push(line);
      },
      describeError: (error: unknown) => String(error),
    };

    expect(await runResetDemoCli(['--force'], deps)).toBe(1);
    expect(await inTenant(demo, () => Lead.countDocuments())).toBe(before);
    expect(await inTenant(demo, () => Session.exists({ _id: admin.sessionId }))).not.toBeNull();

    expect(await runResetDemoCli(['--yes', '--force'], deps)).toBe(0);
    const outcome = JSON.parse(printed.at(-1) ?? '{}') as { result?: string; leads?: number };
    expect(outcome.result).toBe('reset');
    expect(await inTenant(demo, () => Lead.countDocuments())).toBe(outcome.leads);
    expect(outcome.leads).toBeLessThan(before);
    expect(await inTenant(demo, () => Session.exists({ _id: admin.sessionId }))).toBeNull();
  });
});

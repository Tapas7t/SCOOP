// PRD TEAM-6 (members created with a temporary password), AUTH-11 (log in with email or phone)
// and the forced password change on first login.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withoutTenantScope } from '../../db/tenantContext.js';
import {
  dataOf,
  errorOf,
  inTenant,
  makeMember,
  makeTenant,
  type TestUser,
} from '../../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp } from '../../test/testApp.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { Session } from '../auth/session.model.js';
import type { TenantDocument } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';

const { app } = createTestApp();
const TEMP = 'temp-pass-123';

let tenantA: TenantDocument;
let adminA: TestUser;
let agentA: TestUser;
let adminB: TestUser;
let counter = 0;

/** A fresh Indian mobile number in the local format people type. */
const nextPhone = () => `97300 ${String(10_000 + ++counter)}`;
const e164 = (local: string) => `+91${local.replace(/\s/g, '')}`;

const createMember = (headers: { Authorization: string }, body: Record<string, unknown>) =>
  request(app)
    .post('/api/v1/team/members')
    .set(headers)
    .send({ name: 'Sunil Agent', role: 'agent', temporaryPassword: TEMP, ...body });

const login = (identifier: string, password: string) =>
  request(app).post('/api/v1/auth/login').send({ identifier, password });

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

async function loggedIn(identifier: string, password: string) {
  const res = await login(identifier, password);
  expect(res.status).toBe(200);
  return dataOf<{ accessToken: string; user: { mustChangePassword: boolean } }>(res);
}

beforeAll(async () => {
  await startMemoryMongo();
  tenantA = await makeTenant('Members A');
  const tenantB = await makeTenant('Members B');
  adminA = await makeMember(tenantA, 'admin@members-a.example', 'admin');
  agentA = await makeMember(tenantA, 'agent@members-a.example', 'agent');
  adminB = await makeMember(tenantB, 'admin@members-b.example', 'admin');
}, 180_000);

afterAll(async () => {
  await stopMemoryMongo();
});

describe('POST /team/members (temporary password)', () => {
  it('creates an active member without an email, flagged to change the password', async () => {
    const phone = nextPhone();
    const res = await createMember(adminA.headers, { phone, email: '' });
    expect(res.status).toBe(201);
    const member = dataOf<{
      id: string;
      phone: string;
      email: string | null;
      status: string;
      mustChangePassword: boolean;
    }>(res);
    expect(member).toMatchObject({
      phone: e164(phone),
      email: null,
      status: 'active',
      mustChangePassword: true,
    });
    expect(JSON.stringify(res.body)).not.toContain(TEMP);
    const audit = await inTenant(tenantA, () =>
      AuditLog.findOne({ action: 'user.create_with_password', 'target.id': member.id }),
    );
    expect(audit?.meta).toMatchObject({ role: 'agent', hasEmail: false });
  });

  it('allows any number of members without an email', async () => {
    expect((await createMember(adminA.headers, { phone: nextPhone() })).status).toBe(201);
    expect((await createMember(adminA.headers, { phone: nextPhone() })).status).toBe(201);
  });

  it('keeps phone and email unique across every business', async () => {
    const phone = nextPhone();
    expect((await createMember(adminA.headers, { phone })).status).toBe(201);
    const samePhoneOtherBusiness = await createMember(adminB.headers, { phone: e164(phone) });
    expect(samePhoneOtherBusiness.status).toBe(409);
    expect(errorOf(samePhoneOtherBusiness).fields?.phone).toBeDefined();

    const takenEmail = await createMember(adminB.headers, {
      phone: nextPhone(),
      email: 'agent@members-a.example',
    });
    expect(takenEmail.status).toBe(409);
    expect(errorOf(takenEmail).fields?.email).toBeDefined();
  });

  it('refuses an existing member taking a phone someone else has', async () => {
    const phone = nextPhone();
    await createMember(adminA.headers, { phone });
    const res = await request(app)
      .patch(`/api/v1/team/${agentA.id}`)
      .set(adminA.headers)
      .send({ phone });
    expect(res.status).toBe(409);
    expect(errorOf(res).fields?.phone).toBeDefined();
    const own = await request(app).patch('/api/v1/users/me').set(agentA.headers).send({ phone });
    expect(own.status).toBe(409);
  });

  it('requires a phone, a strong-enough password and an admin', async () => {
    const res = await createMember(adminA.headers, { phone: '', temporaryPassword: 'short' });
    expect(res.status).toBe(400);
    expect(Object.keys(errorOf(res).fields ?? {})).toEqual(
      expect.arrayContaining(['phone', 'temporaryPassword']),
    );
    const asAgent = await createMember(agentA.headers, { phone: nextPhone() });
    expect(asAgent.status).toBe(403);
  });
});

describe('first login with a temporary password', () => {
  it('logs in by phone, is held to changing the password, then works normally', async () => {
    const phone = nextPhone();
    await createMember(adminA.headers, {
      phone,
      email: `sunil${String(counter)}@members-a.example`,
    });

    const first = await loggedIn(phone, TEMP);
    expect(first.user.mustChangePassword).toBe(true);
    const headers = bearer(first.accessToken);

    expect((await request(app).get('/api/v1/users/me').set(headers)).status).toBe(200);
    const leads = await request(app).get('/api/v1/leads').set(headers);
    expect(leads.status).toBe(403);
    expect(errorOf(leads).code).toBe('PASSWORD_CHANGE_REQUIRED');

    const same = await request(app)
      .post('/api/v1/auth/change-password')
      .set(headers)
      .send({ currentPassword: TEMP, newPassword: TEMP });
    expect(errorOf(same).fields?.newPassword).toBeDefined();
    const wrong = await request(app)
      .post('/api/v1/auth/change-password')
      .set(headers)
      .send({ currentPassword: 'not-the-temp', newPassword: 'my-own-pass-1' });
    expect(errorOf(wrong).fields?.currentPassword).toBeDefined();

    const changed = await request(app)
      .post('/api/v1/auth/change-password')
      .set(headers)
      .send({ currentPassword: TEMP, newPassword: 'my-own-pass-1' });
    expect(changed.status).toBe(200);
    expect((await request(app).get('/api/v1/leads').set(headers)).status).toBe(200);
    expect((await login(phone, TEMP)).status).toBe(401);
    const again = await loggedIn(e164(phone), 'my-own-pass-1');
    expect(again.user.mustChangePassword).toBe(false);
  });

  it('signs out other devices when the password changes', async () => {
    const phone = nextPhone();
    await createMember(adminA.headers, { phone });
    const a = await loggedIn(phone, TEMP);
    await loggedIn(phone, TEMP);
    const user = await withoutTenantScope('test', () => User.findOne({ phone: e164(phone) }));
    const count = () =>
      withoutTenantScope('test', () => Session.countDocuments({ userId: user?._id }));
    expect(await count()).toBe(2);
    await request(app)
      .post('/api/v1/auth/change-password')
      .set(bearer(a.accessToken))
      .send({ currentPassword: TEMP, newPassword: 'my-own-pass-2' });
    expect(await count()).toBe(1);
  });
});

describe('POST /auth/login with email or phone', () => {
  it('gives the same generic answer for an unknown phone, a wrong password and junk', async () => {
    const phone = nextPhone();
    await createMember(adminA.headers, { phone });
    const unknown = await login('97399 99999', TEMP);
    const wrong = await login(phone, 'wrong-pass-1');
    const junk = await login('not a phone', TEMP);
    for (const res of [unknown, wrong, junk]) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual(unknown.body);
    }
    expect(errorOf(unknown).code).toBe('INVALID_CREDENTIALS');
  });

  it('locks the account after 5 wrong passwords, whichever identifier is used', async () => {
    const phone = nextPhone();
    const email = `lock${String(counter)}@members-a.example`;
    await createMember(adminA.headers, { phone, email });
    for (let i = 0; i < 4; i += 1) await login(i % 2 ? email : phone, 'wrong-pass-1');
    const fifth = await login(e164(phone), 'wrong-pass-1');
    expect(fifth.status).toBe(423);
    expect((await login(email, TEMP)).status).toBe(423);
  });

  it('still accepts the older { email } body', async () => {
    const phone = nextPhone();
    const email = `legacy${String(counter)}@members-a.example`;
    await createMember(adminA.headers, { phone, email });
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: email.toUpperCase(), password: TEMP });
    expect(res.status).toBe(200);
  });
});

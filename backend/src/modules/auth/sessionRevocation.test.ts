// M1: an access token works only while its sign-in session is live. Every way a session ends
// (logout, signing a device out, password reset or change, refresh-token theft, expiry) ends
// its access tokens at once; deactivation and suspension keep their own answers.
import { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runWithTenant, withoutTenantScope } from '../../db/tenantContext.js';
import {
  errorOf,
  makeMember,
  makeTenant,
  startSession,
  type TestUser,
  tokenFor,
} from '../../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp, TEST_AUTH_CONFIG, tokenFromMail } from '../../test/testApp.js';
import { Tenant, type TenantDocument } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import { hashPassword } from './password.js';
import { liveSessionExists } from './sessionCheck.js';
import { Session } from './session.model.js';
import { signPlatformAccessToken } from './tokens.js';

const PASSWORD = 'revocation-test-password';
const { app, mails } = createTestApp();

let tenant: TenantDocument;
let otherTenant: TenantDocument;
let admin: TestUser;
let counter = 0;

interface Device {
  token: string;
  cookie: string;
}

function setCookies(res: request.Response): string[] {
  const raw: unknown = res.headers['set-cookie'];
  return Array.isArray(raw) ? raw.map(String) : [];
}

function refreshCookie(res: request.Response): string {
  const pair = setCookies(res)
    .find((c) => c.startsWith('scoop_rt='))
    ?.split(';')[0];
  if (pair === undefined) throw new Error('no refresh cookie');
  return pair;
}

function sessionIdOf(token: string): string {
  const payload = JSON.parse(
    Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'),
  ) as { sid: string };
  return payload.sid;
}

/** An agent with a password, in `where` (default: the main business). */
async function agentWithPassword(
  where: TenantDocument = tenant,
): Promise<TestUser & { email: string }> {
  counter += 1;
  const email = `revoke${String(counter)}@m1.example`;
  const member = await makeMember(where, email, 'agent');
  const passwordHash = await hashPassword(PASSWORD);
  await runWithTenant({ tenantId: where.id, userId: null, role: 'system' }, () =>
    User.updateOne({ _id: member.user._id }, { $set: { passwordHash } }),
  );
  return { ...member, email };
}

async function signIn(email: string, password = PASSWORD): Promise<Device> {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return {
    token: (res.body as { data: { accessToken: string } }).data.accessToken,
    cookie: refreshCookie(res),
  };
}

const me = (token: string) =>
  request(app).get('/api/v1/users/me').set('Authorization', `Bearer ${token}`);

async function expectRevoked(token: string) {
  const res = await me(token);
  expect(res.status).toBe(401);
  expect(errorOf(res).code).toBe('TOKEN_EXPIRED');
}

beforeAll(async () => {
  await startMemoryMongo();
  tenant = await makeTenant('Revocation Co');
  otherTenant = await makeTenant('Other Revocation Co');
  admin = await makeMember(tenant, 'admin@m1.example', 'admin');
}, 180_000);

afterAll(stopMemoryMongo);

describe('access tokens end with their session', () => {
  it('logout: that device’s token stops at once; the user’s other device keeps working', async () => {
    const user = await agentWithPassword();
    const [laptop, phone] = [await signIn(user.email), await signIn(user.email)];
    expect((await me(laptop.token)).status).toBe(200);
    const res = await request(app).post('/api/v1/auth/logout').set('Cookie', laptop.cookie);
    expect(res.status).toBe(200);
    await expectRevoked(laptop.token);
    expect((await me(phone.token)).status).toBe(200);
  });

  it('signing a device out (DELETE /auth/sessions/:id) stops only that device', async () => {
    const user = await agentWithPassword();
    const [a, b] = [await signIn(user.email), await signIn(user.email)];
    const res = await request(app)
      .delete(`/api/v1/auth/sessions/${sessionIdOf(b.token)}`)
      .set('Authorization', `Bearer ${a.token}`);
    expect(res.status).toBe(200);
    await expectRevoked(b.token);
    expect((await me(a.token)).status).toBe(200);
  });

  it('password reset: every token of the user stops', async () => {
    const user = await agentWithPassword();
    const [a, b] = [await signIn(user.email), await signIn(user.email)];
    const before = mails.length;
    await request(app).post('/api/v1/auth/forgot-password').send({ email: user.email });
    await vi.waitFor(() => {
      expect(mails.length).toBe(before + 1);
    });
    const reset = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: tokenFromMail(mails.at(-1)), password: 'A-brand-new-password-1' });
    expect(reset.status).toBe(200);
    await expectRevoked(a.token);
    await expectRevoked(b.token);
  });

  it('password change: other devices stop, the device it was changed on keeps working', async () => {
    const user = await agentWithPassword();
    const [current, other] = [await signIn(user.email), await signIn(user.email)];
    const res = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${current.token}`)
      .send({ currentPassword: PASSWORD, newPassword: 'Changed-password-1' });
    expect(res.status).toBe(200);
    await expectRevoked(other.token);
    expect((await me(current.token)).status).toBe(200);
  });

  it('refresh-token reuse (theft): every token of the user stops, the thief’s included', async () => {
    const user = await agentWithPassword();
    const victim = await signIn(user.email);
    const other = await signIn(user.email);
    const rotated = await request(app).post('/api/v1/auth/refresh').set('Cookie', victim.cookie);
    expect(rotated.status).toBe(200);
    const thiefToken = (rotated.body as { data: { accessToken: string } }).data.accessToken;
    // The grace window for the old cookie has passed.
    await withoutTenantScope('test: end the grace window', () =>
      Session.updateMany({ userId: user.user._id }, { $set: { graceTokens: [] } }),
    );
    const replay = await request(app).post('/api/v1/auth/refresh').set('Cookie', victim.cookie);
    expect(replay.status).toBe(401);
    await expectRevoked(thiefToken);
    await expectRevoked(other.token);
  });

  it('an expired session (before the TTL monitor removes it) stops its token', async () => {
    const user = await agentWithPassword();
    const device = await signIn(user.email);
    await withoutTenantScope('test: expire session', () =>
      Session.updateOne(
        { _id: new Types.ObjectId(sessionIdOf(device.token)) },
        { $set: { expiresAt: new Date(Date.now() - 1_000) } },
      ),
    );
    await expectRevoked(device.token);
  });

  it('a token naming another user’s session (same business) is refused', async () => {
    const [mine, theirs] = [await agentWithPassword(), await agentWithPassword()];
    const forged = tokenFor(mine.user, theirs.sessionId);
    await expectRevoked(forged);
  });

  it('a token naming a session of another business is refused (tenant scope)', async () => {
    const outsider = await agentWithPassword(otherTenant);
    const mine = await agentWithPassword();
    // The other business's session id, in an otherwise valid token of this business.
    await expectRevoked(tokenFor(mine.user, outsider.sessionId));
  });

  it('a refresh within the grace window (two tabs) keeps both tabs’ tokens valid', async () => {
    const user = await agentWithPassword();
    const device = await signIn(user.email);
    const [tab1, tab2] = await Promise.all([
      request(app).post('/api/v1/auth/refresh').set('Cookie', device.cookie),
      request(app).post('/api/v1/auth/refresh').set('Cookie', device.cookie),
    ]);
    expect([tab1.status, tab2.status]).toEqual([200, 200]);
    for (const res of [tab1, tab2]) {
      const token = (res.body as { data: { accessToken: string } }).data.accessToken;
      expect(sessionIdOf(token)).toBe(sessionIdOf(device.token));
      expect((await me(token)).status).toBe(200);
    }
  });

  it('a refresh racing a revocation never leaves the revoked session usable', async () => {
    for (let round = 0; round < 5; round += 1) {
      const user = await agentWithPassword();
      const keeper = await signIn(user.email);
      const target = await signIn(user.email);
      const [refreshed, revoked] = await Promise.all([
        request(app).post('/api/v1/auth/refresh').set('Cookie', target.cookie),
        request(app)
          .delete(`/api/v1/auth/sessions/${sessionIdOf(target.token)}`)
          .set('Authorization', `Bearer ${keeper.token}`),
      ]);
      expect(revoked.status).toBe(200);
      // Whichever ran first: nothing the target session had or got still works.
      await expectRevoked(target.token);
      if (refreshed.status === 200) {
        await expectRevoked((refreshed.body as { data: { accessToken: string } }).data.accessToken);
        const again = await request(app)
          .post('/api/v1/auth/refresh')
          .set('Cookie', refreshCookie(refreshed));
        expect(again.status).toBe(401);
      } else {
        expect(refreshed.status).toBe(401);
      }
      expect((await me(keeper.token)).status).toBe(200);
    }
  });
});

describe('account and business events keep their own answers', () => {
  it('deactivation: the user’s token is refused at once with TOKEN_INVALID', async () => {
    const user = await agentWithPassword();
    const device = await signIn(user.email);
    const res = await request(app)
      .post(`/api/v1/team/${user.id}/deactivate`)
      .set(admin.headers)
      .send({ handover: 'redistribute' });
    expect(res.status).toBe(200);
    const after = await me(device.token);
    expect(after.status).toBe(401);
    expect(errorOf(after).code).toBe('TOKEN_INVALID');
    // Its sessions are gone too: no refresh either.
    expect(
      (await request(app).post('/api/v1/auth/refresh').set('Cookie', device.cookie)).status,
    ).toBe(401);
  });

  it('platform suspension: every token of the business is refused at once with TENANT_SUSPENDED', async () => {
    const suspended = await makeTenant('Suspended Co');
    const user = await agentWithPassword(suspended);
    const device = await signIn(user.email);
    const owner = signPlatformAccessToken(
      new Types.ObjectId().toString(),
      TEST_AUTH_CONFIG.platformTokenSecret,
      300,
    );
    const res = await request(app)
      .patch(`/api/v1/platform/tenants/${suspended.id}`)
      .set('Authorization', `Bearer ${owner}`)
      .send({ status: 'suspended' });
    expect(res.status).toBe(200);
    for (const token of [device.token, user.token]) {
      const after = await me(token);
      expect(after.status).toBe(403);
      expect(errorOf(after).code).toBe('TENANT_SUSPENDED');
    }
    expect(await Tenant.exists({ _id: suspended._id, status: 'suspended' })).not.toBeNull();
  });

  it('a fresh session of a user still works (fixtures and login sign real sessions)', async () => {
    const user = await agentWithPassword();
    const sessionId = await startSession(user.user);
    expect((await me(tokenFor(user.user, sessionId))).status).toBe(200);
  });
});

describe('the session lookup', () => {
  it('fails closed: a database error during the lookup is a 500, never access', async () => {
    const user = await agentWithPassword();
    const failing = {
      select: () => failing,
      hint: () => failing,
      lean: () => Promise.reject(new Error('connection to the database lost')),
    };
    const spy = vi.spyOn(Session, 'findOne').mockImplementationOnce(() => failing as never);
    try {
      const res = await me(user.token);
      expect(res.status).toBe(500);
      expect(errorOf(res).code).toBe('INTERNAL_ERROR');
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
    // And with the database back, the same token works.
    expect((await me(user.token)).status).toBe(200);
  });

  it('reads one key and one document on the _id index, however many sessions the user has', async () => {
    const user = await agentWithPassword();
    for (let i = 0; i < 50; i += 1) await startSession(user.user);
    const newest = await startSession(user.user); // last: the worst case for a userId index walk

    const real = Session.findOne.bind(Session);
    let captured: ReturnType<typeof Session.findOne> | undefined;
    const spy = vi.spyOn(Session, 'findOne').mockImplementationOnce(((
      ...args: Parameters<typeof Session.findOne>
    ) => {
      captured = real(...args);
      return captured;
    }) as never);
    const ctx = { tenantId: tenant.id, userId: user.id, role: 'agent' as const };
    try {
      expect(await runWithTenant(ctx, () => liveSessionExists(newest, user.id))).toBe(true);
    } finally {
      spy.mockRestore();
    }
    if (captured === undefined) throw new Error('lookup not captured');
    expect(captured.getOptions().hint).toEqual({ _id: 1 });
    // The executed query (tenant scope included), explained.
    const plan = JSON.stringify(
      await runWithTenant(ctx, () => captured?.clone().explain('executionStats')),
    );
    expect(plan).toContain('"indexName":"_id_"');
    expect(plan).not.toContain('"indexName":"tenantId_1_userId_1"');
    expect(plan).toContain('"totalKeysExamined":1');
    expect(plan).toContain('"totalDocsExamined":1');
    expect(plan).toContain(tenant.id); // the tenant scope is part of the filter
  });
});

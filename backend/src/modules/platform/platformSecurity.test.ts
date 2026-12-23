// Platform owner access after sign-in: removed and deactivated owners, revoked tokens, attempts
// to get around the checks, which address is recorded, and what the audit log keeps.
import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { withoutTenantScope } from '../../db/tenantContext.js';
import { errorOf, makeMember, makePlatformOwner, makeTenant } from '../../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp, TEST_AUTH_CONFIG } from '../../test/testApp.js';
import { stepAt, totp, TOTP_STEP_SECONDS } from '../../utils/totp.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { signPlatformAccessToken } from '../auth/tokens.js';
import { Tenant } from '../tenants/tenant.model.js';
import {
  createPlatformAdmin,
  resetPlatformMfa,
  setPlatformAdminStatus,
} from './platform.service.js';
import { PlatformAdmin } from './platformAdmin.model.js';

const PASSWORD = 'platform-security-123';
const KEY = TEST_AUTH_CONFIG.encryptionKey;
const SECRET = TEST_AUTH_CONFIG.platformTokenSecret;
const { app } = createTestApp();

interface Owner {
  id: string;
  email: string;
  secret: string;
  lastStep: number;
}
let counter = 0;

async function newOwner(): Promise<Owner> {
  counter += 1;
  const email = `owner${String(counter)}@security.example`;
  const { admin, mfaSecret } = await createPlatformAdmin({
    email,
    name: 'Owner',
    password: PASSWORD,
    encryptionKey: KEY,
  });
  return { id: admin.id, email, secret: mfaSecret, lastStep: 0 };
}

/** The code for the next unused step (the server refuses a code twice). */
function nextCode(owner: Owner): string {
  const step = Math.max(stepAt(Date.now()), owner.lastStep + 1);
  owner.lastStep = step;
  return totp(owner.secret, step * TOTP_STEP_SECONDS * 1000);
}

const attempt = (owner: Owner, password = PASSWORD, code = nextCode(owner), on = app) =>
  request(on).post('/api/v1/platform/auth/login').send({ email: owner.email, password, code });

async function signIn(owner: Owner, on = app): Promise<string> {
  const res = await attempt(owner, PASSWORD, nextCode(owner), on);
  expect(res.status).toBe(200);
  return (res.body as { data: { accessToken: string } }).data.accessToken;
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const list = (token: string) => request(app).get('/api/v1/platform/tenants').set(bearer(token));
const logout = (token: string, on = app) =>
  request(on).post('/api/v1/platform/auth/logout').set(bearer(token));

async function expectRefused(token: string) {
  const res = await list(token);
  expect(res.status).toBe(401);
  expect(errorOf(res).code).toBe('TOKEN_INVALID');
}

const audits = (filter: Record<string, unknown>) =>
  withoutTenantScope('test', () => AuditLog.find(filter).sort({ _id: 1 }).lean());

beforeAll(startMemoryMongo, 180_000);
afterAll(stopMemoryMongo);

describe('owners who lost access', () => {
  it('a removed owner is refused on every platform route, though the token is still valid', async () => {
    const owner = await newOwner();
    const tenant = await makeTenant('Removed Owner Co');
    const token = await signIn(owner);
    expect((await list(token)).status).toBe(200);
    await PlatformAdmin.deleteOne({ _id: owner.id });

    const base = '/api/v1/platform';
    const id = tenant.id;
    for (const [method, path] of [
      ['get', '/tenants'],
      ['post', '/tenants'],
      ['get', `/tenants/${id}`],
      ['patch', `/tenants/${id}`],
      ['post', `/tenants/${id}/approve`],
      ['post', `/tenants/${id}/reject`],
      ['post', `/tenants/${id}/admins/${id}/resend-invite`],
      ['get', '/settings'],
      ['patch', '/settings'],
      ['post', '/auth/logout'],
    ] as const) {
      const res = await request(app)
        [method](base + path)
        .set(bearer(token))
        .send(method === 'get' ? undefined : { status: 'suspended' });
      expect(res.status, `${method} ${path}`).toBe(401);
      expect(errorOf(res).code).toBe('TOKEN_INVALID');
    }
    expect((await Tenant.findById(id))?.status).toBe('active');
  });

  it('a deactivated owner loses access at once and cannot sign in; others are unaffected', async () => {
    const [owner, other] = [await newOwner(), await newOwner()];
    const [token, otherToken] = [await signIn(owner), await signIn(other)];
    expect(await setPlatformAdminStatus(owner.email, 'deactivated')).toEqual({ changed: true });

    await expectRefused(token);
    expect((await list(otherToken)).status).toBe(200);
    // Right password and code: the same answer as a wrong password.
    const res = await attempt(owner);
    expect(res.status).toBe(401);
    expect(errorOf(res).code).toBe('INVALID_CREDENTIALS');

    owner.lastStep -= 1; // refused before the code was used up

    // Back in: old tokens stay dead, a new sign-in works.
    await setPlatformAdminStatus(owner.email, 'active');
    await expectRefused(token);
    expect((await list(await signIn(owner))).status).toBe(200);
  });

  it('the status alone is enough, e.g. when set directly in the database', async () => {
    const owner = await newOwner();
    const token = await signIn(owner);
    await PlatformAdmin.updateOne({ _id: owner.id }, { $set: { status: 'deactivated' } });
    await expectRefused(token);
  });

  it('never deactivates the last active owner, even when two are deactivated at once', async () => {
    const [a, b] = [await newOwner(), await newOwner()];
    await PlatformAdmin.updateMany(
      { _id: { $nin: [a.id, b.id] } },
      { $set: { status: 'deactivated' } },
    );
    const results = await Promise.allSettled([
      setPlatformAdminStatus(a.email, 'deactivated'),
      setPlatformAdminStatus(b.email, 'deactivated'),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await PlatformAdmin.countDocuments({ status: 'active' })).toBe(1);
  });

  it('an owner created before these fields existed keeps working, and can log out', async () => {
    const owner = await newOwner();
    await PlatformAdmin.collection.updateOne(
      { _id: new Types.ObjectId(owner.id) },
      { $unset: { status: '', tokenVersion: '' } },
    );
    const token = await signIn(owner);
    expect((await list(token)).status).toBe(200);
    expect((await logout(token)).status).toBe(200);
    await expectRefused(token);
    expect((await list(await signIn(owner))).status).toBe(200);
  });
});

describe('logout and revocation', () => {
  it('logout ends every token the owner holds, and only theirs', async () => {
    const [owner, other] = [await newOwner(), await newOwner()];
    const [laptop, phone] = [await signIn(owner), await signIn(owner)];
    const otherToken = await signIn(other);
    expect((await logout(laptop)).status).toBe(200);
    await expectRefused(laptop);
    await expectRefused(phone);
    expect((await list(otherToken)).status).toBe(200);
  });

  it('repeated and simultaneous logouts revoke once, and never a later sign-in', async () => {
    const owner = await newOwner();
    const token = await signIn(owner);
    const answers = await Promise.all([1, 2, 3, 4].map(() => logout(token)));
    // One that lost the race may be refused already; none may fail any other way.
    for (const res of answers) expect([200, 401]).toContain(res.status);
    expect(answers.some((res) => res.status === 200)).toBe(true);
    expect((await PlatformAdmin.findById(owner.id))?.tokenVersion).toBe(1);
    expect(await audits({ action: 'platform.logout', actorId: owner.id })).toHaveLength(1);

    const fresh = await signIn(owner);
    expect((await logout(token)).status).toBe(401);
    expect((await list(fresh)).status).toBe(200);
  });

  it('requests racing a logout are answered or refused; everything after it is refused', async () => {
    const owner = await newOwner();
    const token = await signIn(owner);
    const [out, ...others] = await Promise.all([
      logout(token),
      ...[1, 2, 3, 4].map(() => list(token)),
    ]);
    expect(out.status).toBe(200);
    for (const res of others) expect([200, 401]).toContain(res.status);
    await expectRefused(token);
  });

  it('a new authenticator key ends existing tokens', async () => {
    const owner = await newOwner();
    const token = await signIn(owner);
    owner.secret = await resetPlatformMfa(owner.email, KEY);
    owner.lastStep = 0;
    await expectRefused(token);
    expect((await list(await signIn(owner))).status).toBe(200);
  });

  it('a sign-in overtaken by a deactivation gets a token that does not work', async () => {
    const owner = await newOwner();
    await newOwner(); // so this isn't the last active one
    const original = PlatformAdmin.updateOne.bind(PlatformAdmin);
    let done = false;
    // Deactivate after the credentials were read, just before the code is claimed.
    const spy = vi.spyOn(PlatformAdmin, 'updateOne').mockImplementation(((
      ...args: Parameters<typeof original>
    ) => {
      if (done) return original(...args);
      done = true;
      return setPlatformAdminStatus(owner.email, 'deactivated').then(() => original(...args));
    }) as never);
    const res = await attempt(owner);
    spy.mockRestore();
    expect(done).toBe(true);
    if (res.status === 200) {
      await expectRefused((res.body as { data: { accessToken: string } }).data.accessToken);
    } else expect(res.status).toBe(401);
  });

  it('signing out still works when the address has used up its sign-in attempts', async () => {
    const strict = createTestApp({
      rateLimits: { authPerMinute: 2, apiPerMinute: 1_000, apiPerIpPerMinute: 1_000 },
    }).app;
    const owner = await newOwner();
    const token = await signIn(owner, strict);
    await attempt(owner, 'wrong-password-123', '000000', strict);
    expect((await attempt(owner, PASSWORD, '000000', strict)).status).toBe(429);
    expect((await logout(token, strict)).status).toBe(200);
  });
});

describe('getting around the owner check', () => {
  const raw = (sub: string, claims: object, secret = SECRET, audience = 'scoop:platform') =>
    jwt.sign(claims, secret, {
      algorithm: 'HS256',
      expiresIn: 300,
      audience,
      issuer: 'scoop-api',
      subject: sub,
    });

  it('refuses missing, stale, future and malformed versions, and forged tokens', async () => {
    const owner = await newOwner();
    const good = raw(owner.id, { typ: 'platform', ver: 0 });
    expect((await list(good)).status).toBe(200); // the control: this shape is the real one

    for (const token of [
      raw(owner.id, { typ: 'platform' }), // issued before versions existed
      raw(owner.id, { typ: 'platform', ver: 1 }),
      raw(owner.id, { typ: 'platform', ver: -1 }),
      raw(owner.id, { typ: 'platform', ver: '0' }),
      raw(owner.id, { typ: 'platform', ver: { $gte: 0 } }),
      raw(owner.id, { typ: 'tenant', ver: 0 }),
      raw(owner.id, { typ: 'platform', ver: 0 }, 'x'.repeat(64)),
      raw(owner.id, { typ: 'platform', ver: 0 }, SECRET, 'scoop:tenant'),
      raw(new Types.ObjectId().toString(), { typ: 'platform', ver: 0 }), // nobody
    ]) {
      await expectRefused(token);
    }
  });

  it('a business admin gets nowhere, even with a platform token for their own user id', async () => {
    const member = await makeMember(await makeTenant('Bypass Co'), 'admin@bypass.example', 'admin');
    await expectRefused(member.token);
    await expectRefused(
      signPlatformAccessToken({ adminId: member.id, tokenVersion: 0 }, SECRET, 300),
    );
    // Their own session is untouched by any of this.
    const me = await request(app).get('/api/v1/users/me').set(bearer(member.token));
    expect(me.status).toBe(200);
  });
});

describe('recorded address and sign-in limits behind a proxy', () => {
  const failFrom = (on: typeof app, forwardedFor: string, owner: Owner) =>
    request(on)
      .post('/api/v1/platform/auth/login')
      .set('X-Forwarded-For', forwardedFor)
      .send({ email: owner.email, password: 'wrong-password-123', code: '000000' });

  it.each([
    [1, '6.6.6.6, 203.0.113.9', '203.0.113.9'],
    [2, '6.6.6.6, 203.0.113.20, 198.51.100.1', '203.0.113.20'],
  ])('%i hop(s): audits the trusted address, not one the client sent', async (hops, sent, real) => {
    const owner = await newOwner();
    const { app: behind } = createTestApp({ trustProxyHops: hops });
    expect((await failFrom(behind, sent, owner)).status).toBe(401);
    const [entry] = await audits({ action: 'platform.login_failed', actorId: owner.id });
    expect(entry?.ip).toBe(real);
  });

  it('spoofed entries do not buy more sign-in attempts', async () => {
    const owner = await newOwner();
    const { app: behind } = createTestApp({
      trustProxyHops: 1,
      rateLimits: { authPerMinute: 2, apiPerMinute: 1_000, apiPerIpPerMinute: 1_000 },
    });
    expect((await failFrom(behind, '1.1.1.1, 203.0.113.50', owner)).status).toBe(401);
    expect((await failFrom(behind, '2.2.2.2, 203.0.113.50', owner)).status).toBe(401);
    expect((await failFrom(behind, '3.3.3.3, 203.0.113.50', owner)).status).toBe(429);
    expect((await failFrom(behind, '203.0.113.51', owner)).status).toBe(401);
  });

  // Production (measured, docs/DEPLOYMENT_NOTES.md 9.4): visitor, then three proxy addresses.
  // The proxies differ from request to request; Vercel removes what the client sent, but the
  // result must not depend on that.
  describe('production chain, TRUST_PROXY=4', () => {
    const chain = (visitor: string, n = 1, sent = '') =>
      `${sent}${visitor}, 198.51.100.${String(n)}, 192.0.2.${String(n)}, 10.0.0.${String(n)}`;
    const forged = '203.0.113.10, 203.0.113.11, 203.0.113.12, ';

    it('audits the visitor on failure, sign-in and logout, forged entries or not', async () => {
      const { app: behind } = createTestApp({ trustProxyHops: 4 });
      const owner = await newOwner();
      expect((await failFrom(behind, chain('203.0.113.70', 1, forged), owner)).status).toBe(401);
      const login = await attempt(owner, PASSWORD, nextCode(owner), behind).set(
        'X-Forwarded-For',
        chain('203.0.113.71', 2),
      );
      expect(login.status).toBe(200);
      const token = (login.body as { data: { accessToken: string } }).data.accessToken;
      await logout(token, behind).set('X-Forwarded-For', chain('203.0.113.72', 3, forged));
      const entries = await audits({ actorId: owner.id });
      expect(entries.map((e) => [e.action, e.ip])).toEqual([
        ['platform.login_failed', '203.0.113.70'],
        ['platform.login', '203.0.113.71'],
        ['platform.logout', '203.0.113.72'],
      ]);
    });

    it('limits each visitor separately, whichever proxies carried the request', async () => {
      const { app: behind } = createTestApp({
        trustProxyHops: 4,
        rateLimits: { authPerMinute: 2, apiPerMinute: 1_000, apiPerIpPerMinute: 1_000 },
      });
      const owner = await newOwner();
      const from = async (forwarded: string) => (await failFrom(behind, forwarded, owner)).status;
      expect(await from(chain('203.0.113.80', 1))).toBe(401);
      expect(await from(chain('203.0.113.80', 2, '1.1.1.1, '))).toBe(401);
      expect(await from(chain('203.0.113.80', 3, forged))).toBe(429);
      // Someone else behind the very same proxies is not affected.
      expect(await from(chain('203.0.113.81', 1))).toBe(401);
    });

    it('the general API limit uses the visitor too', async () => {
      const { app: behind } = createTestApp({
        trustProxyHops: 4,
        rateLimits: { apiPerMinute: 2, apiPerIpPerMinute: 1_000 },
      });
      const get = async (forwarded: string) =>
        (await request(behind).get('/api/v1/platform/tenants').set('X-Forwarded-For', forwarded))
          .status;
      expect(await get(chain('203.0.113.90', 1))).toBe(401);
      expect(await get(chain('203.0.113.90', 2, forged))).toBe(401);
      expect(await get(chain('203.0.113.90', 3))).toBe(429);
      expect(await get(chain('203.0.113.91', 3))).toBe(401);
    });

    it('a forged request that skips the web app is refused before any of this', async () => {
      const { app: locked } = createTestApp({
        trustProxyHops: 4,
        originLock: { secrets: ['test-origin-lock-'.padEnd(48, 'x')] },
      });
      const owner = await newOwner();
      expect((await failFrom(locked, chain('203.0.113.95'), owner)).status).toBe(403);
      expect(await audits({ actorId: owner.id })).toHaveLength(0);
    });
  });
});

describe('audit log', () => {
  it('records each owner security event once, without personal data or secrets', async () => {
    const owner = await newOwner();
    await newOwner();
    await attempt(owner, 'wrong-password-123', '000000');
    await attempt(owner, PASSWORD, '000000');
    const token = await signIn(owner);
    await logout(token);
    const newSecret = await resetPlatformMfa(owner.email, KEY);
    await setPlatformAdminStatus(owner.email, 'deactivated');
    expect(await setPlatformAdminStatus(owner.email, 'deactivated')).toEqual({ changed: false });
    owner.secret = newSecret;
    owner.lastStep = 0;
    await attempt(owner);

    const entries = await audits({ $or: [{ actorId: owner.id }, { 'target.id': owner.id }] });
    expect(entries.map((e) => [e.actorType, e.action, e.meta as unknown])).toEqual([
      ['system', 'platform.admin_create', {}],
      ['platform', 'platform.login_failed', { reason: 'password' }],
      ['platform', 'platform.login_failed', { reason: 'code' }],
      ['platform', 'platform.login', {}],
      ['platform', 'platform.logout', {}],
      ['system', 'platform.mfa_reset', {}],
      ['system', 'platform.admin_deactivate', {}],
      ['platform', 'platform.login_failed', { reason: 'deactivated' }],
    ]);
    const text = JSON.stringify(entries);
    for (const secret of [owner.email, PASSWORD, 'wrong-password-123', token, newSecret]) {
      expect(text).not.toContain(secret);
    }
  });

  it('a suspension that cannot be recorded does not happen', async () => {
    const owner = await makePlatformOwner('audit-fail@security.example');
    const tenant = await makeTenant('Unrecorded Co');
    const member = await makeMember(tenant, 'admin@unrecorded.example', 'admin');
    const spy = vi.spyOn(AuditLog, 'create').mockRejectedValue(new Error('audit store down'));
    const suspend = () =>
      request(app)
        .patch(`/api/v1/platform/tenants/${tenant.id}`)
        .set(bearer(owner.token))
        .send({ status: 'suspended' });
    expect((await suspend()).status).toBe(500);
    spy.mockRestore();
    const me = () => request(app).get('/api/v1/users/me').set(bearer(member.token));
    expect((await me()).status).toBe(200); // still active, session kept
    expect((await suspend()).status).toBe(200);
    expect((await me()).status).toBe(403);
  });

  it('entries cannot be changed or deleted through the model', async () => {
    const owner = await newOwner();
    const filter = { 'target.id': owner.id };
    await withoutTenantScope('test', async () => {
      await expect(AuditLog.updateOne(filter, { $set: { ip: 'x' } })).rejects.toThrow(
        'append-only',
      );
      await expect(AuditLog.deleteMany(filter)).rejects.toThrow('append-only');
      const entry = await AuditLog.findOne(filter).orFail();
      entry.ip = 'x';
      await expect(entry.save()).rejects.toThrow('append-only');
      await expect(entry.deleteOne()).rejects.toThrow('append-only');
    });
    expect(await audits(filter)).toMatchObject([{ ip: null }]);
  });
});

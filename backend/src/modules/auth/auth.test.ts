import express from 'express';
import jwt from 'jsonwebtoken';
import type { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runWithTenant, withoutTenantScope } from '../../db/tenantContext.js';
import { requireAuth, roleGuard } from '../../middleware/auth.js';
import { errorHandler } from '../../middleware/errorHandler.js';
import type { MailMessage } from '../../services/mailer.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp, TEST_AUTH_CONFIG, tokenFromMail } from '../../test/testApp.js';
import { Tenant } from '../tenants/tenant.model.js';
import { User, type UserDocument } from '../users/user.model.js';
import type { UserRole } from '../users/user.roles.js';
import { Invite } from './invite.model.js';
import { hashPassword } from './password.js';
import { PasswordReset } from './passwordReset.model.js';
import { createAuthService } from './auth.service.js';
import { Session } from './session.model.js';
import { signPlatformAccessToken, signTenantAccessToken } from './tokens.js';

const PASSWORD = 'correct-horse-battery';
const { app, mails } = createTestApp();

let tenantA: Types.ObjectId;
let tenantB: Types.ObjectId;

// ── helpers ────────────────────────────────────────────────────────────────
async function makeUser(
  tenantId: Types.ObjectId,
  email: string,
  options: { role?: UserRole; status?: 'active' | 'invited'; password?: string | null } = {},
): Promise<UserDocument> {
  const password = options.password === undefined ? PASSWORD : options.password;
  const passwordHash = password === null ? undefined : await hashPassword(password);
  return runWithTenant({ tenantId: tenantId.toString(), userId: null, role: 'system' }, () =>
    User.create({
      name: email.split('@')[0] ?? 'User',
      email,
      role: options.role ?? 'agent',
      status: options.status ?? 'active',
      passwordHash,
    }),
  );
}

const login = (email: string, password = PASSWORD) =>
  request(app).post('/api/v1/auth/login').send({ email, password });

/** Asymmetric matcher, typed unknown so it can sit inside typed object literals. */
const anyArray: unknown = expect.any(Array);

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- typed view of a JSON body
function dataOf<T>(res: request.Response): T {
  return (res.body as { data: T }).data;
}

function errorCode(res: request.Response): string | undefined {
  return (res.body as { error?: { code?: string } }).error?.code;
}

function setCookies(res: request.Response): string[] {
  const raw: unknown = res.headers['set-cookie'];
  if (Array.isArray(raw)) return raw.filter((c): c is string => typeof c === 'string');
  return typeof raw === 'string' ? [raw] : [];
}

/** The `scoop_rt=<value>` pair from a response, for sending back as a Cookie header. */
function refreshCookie(res: request.Response): string {
  const pair = setCookies(res)
    .find((c) => c.startsWith('scoop_rt='))
    ?.split(';')[0];
  if (pair === undefined) throw new Error('no refresh cookie');
  return pair;
}

async function loginOk(email: string, password = PASSWORD) {
  const res = await login(email, password);
  expect(res.status).toBe(200);
  return { token: dataOf<{ accessToken: string }>(res).accessToken, cookie: refreshCookie(res) };
}

const refresh = (cookie?: string) => {
  const req = request(app).post('/api/v1/auth/refresh');
  return cookie === undefined ? req : req.set('Cookie', cookie);
};

const me = (token: string) =>
  request(app).get('/api/v1/users/me').set('Authorization', `Bearer ${token}`);

const sessionCount = (userId: Types.ObjectId) =>
  withoutTenantScope('test: count sessions', () => Session.countDocuments({ userId }));

/** Moves the user's just-rotated tokens out of the grace window, as if 30 s had passed. */
const expireGrace = (userId: Types.ObjectId) =>
  withoutTenantScope('test: expire refresh grace', () =>
    Session.updateMany(
      { userId },
      { $set: { 'graceTokens.$[].until': new Date(Date.now() - 1_000) } },
    ),
  );

beforeAll(async () => {
  await startMemoryMongo();
  const [a, b] = await Tenant.create([
    { name: 'Tenant A', slug: 'tenant-a' },
    { name: 'Tenant B', slug: 'tenant-b' },
  ]);
  if (!a || !b) throw new Error('setup failed');
  tenantA = a._id;
  tenantB = b._id;
}, 180_000);

afterAll(async () => {
  await stopMemoryMongo();
});

// ── login ──────────────────────────────────────────────────────────────────
describe('POST /auth/login', () => {
  it('returns an access token, the user and an HttpOnly SameSite=Strict refresh cookie', async () => {
    await makeUser(tenantA, 'login-ok@a.example', { role: 'admin' });
    const res = await login('  Login-OK@A.example ');
    expect(res.status).toBe(200);
    const data = dataOf<{
      accessToken: string;
      tokenType: string;
      expiresIn: number;
      user: object;
    }>(res);
    expect(data.tokenType).toBe('Bearer');
    expect(data.expiresIn).toBe(900);
    expect(data.user).toMatchObject({ email: 'login-ok@a.example', role: 'admin' });
    expect(data.user).not.toHaveProperty('passwordHash');

    const claims = jwt.decode(data.accessToken) as Record<string, unknown>;
    expect(claims).toMatchObject({ tenantId: tenantA.toString(), role: 'admin', typ: 'tenant' });
    expect(claims.sub).toEqual(expect.any(String));

    const cookie = setCookies(res).find((c) => c.startsWith('scoop_rt=')) ?? '';
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(cookie).not.toMatch(/Secure/i); // only in production
  });

  it('sets the Secure flag when configured (production)', async () => {
    await makeUser(tenantA, 'secure@a.example');
    const secureApp = createTestApp({ auth: { ...TEST_AUTH_CONFIG, secureCookies: true } }).app;
    const res = await request(secureApp)
      .post('/api/v1/auth/login')
      .send({ email: 'secure@a.example', password: PASSWORD });
    expect(setCookies(res).find((c) => c.startsWith('scoop_rt='))).toMatch(/Secure/);
  });

  it('gives the same generic answer for a wrong password, an unknown email and an invited user', async () => {
    await makeUser(tenantA, 'generic@a.example');
    await makeUser(tenantA, 'invited@a.example', { status: 'invited', password: null });
    const wrong = await login('generic@a.example', 'not-the-password');
    const unknown = await login('nobody@nowhere.example', 'not-the-password');
    const invited = await login('invited@a.example', 'whatever-password');
    for (const res of [wrong, unknown, invited]) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        success: false,
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email, phone or password' },
      });
    }
  });

  it('locks the account for 15 minutes after 5 failures (423), then lets the user in again', async () => {
    const user = await makeUser(tenantA, 'lockme@a.example');
    for (let i = 1; i <= 4; i += 1) {
      expect((await login('lockme@a.example', 'wrong-password')).status).toBe(401);
    }
    const fifth = await login('lockme@a.example', 'wrong-password');
    expect(fifth.status).toBe(423);
    expect(errorCode(fifth)).toBe('ACCOUNT_LOCKED');
    // Locked even with the right password.
    expect((await login('lockme@a.example')).status).toBe(423);

    const stored = await withoutTenantScope('test', () => User.findById(user._id));
    const lockMs = (stored?.lockUntil?.getTime() ?? 0) - Date.now();
    expect(lockMs).toBeGreaterThan(14 * 60_000);
    expect(lockMs).toBeLessThanOrEqual(15 * 60_000);

    await withoutTenantScope('test: expire lock', () =>
      User.updateOne({ _id: user._id }, { $set: { lockUntil: new Date(Date.now() - 1000) } }),
    );
    expect((await login('lockme@a.example')).status).toBe(200);
  });

  it('rejects malformed input with VALIDATION_ERROR fields', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ identifier: '' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      error: {
        code: 'VALIDATION_ERROR',
        fields: { identifier: anyArray, password: anyArray },
      },
    });
  });
});

// ── tokens ─────────────────────────────────────────────────────────────────
describe('access tokens', () => {
  it('distinguishes missing, expired and invalid tokens', async () => {
    const user = await makeUser(tenantA, 'tokens@a.example');
    const { token } = await loginOk('tokens@a.example');
    expect((await me(token)).status).toBe(200);

    const none = await request(app).get('/api/v1/users/me');
    expect(none.status).toBe(401);
    expect(errorCode(none)).toBe('UNAUTHORIZED');

    const expired = jwt.sign(
      {
        tenantId: tenantA.toString(),
        role: 'agent',
        sid: user._id.toString(),
        typ: 'tenant',
        exp: Math.floor(Date.now() / 1000) - 60,
      },
      TEST_AUTH_CONFIG.accessTokenSecret,
      { algorithm: 'HS256', audience: 'scoop:tenant', issuer: 'scoop-api', subject: user.id },
    );
    const expiredRes = await me(expired);
    expect(expiredRes.status).toBe(401);
    expect(errorCode(expiredRes)).toBe('TOKEN_EXPIRED');

    const tampered = `${token.slice(0, -4)}${token.endsWith('AAAA') ? 'BBBB' : 'AAAA'}`;
    expect(errorCode(await me(tampered))).toBe('TOKEN_INVALID');

    const wrongSecret = jwt.sign({ tenantId: tenantA.toString() }, 'x'.repeat(64));
    expect(errorCode(await me(wrongSecret))).toBe('TOKEN_INVALID');

    const algNone = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(
      JSON.stringify({ sub: user.id, tenantId: tenantA.toString(), role: 'admin', typ: 'tenant' }),
    ).toString('base64url')}.`;
    expect(errorCode(await me(algNone))).toBe('TOKEN_INVALID');
  });

  it('a token for a tenant that no longer exists is invalid', async () => {
    const ghost = signTenantAccessToken(
      {
        sub: tenantA.toString(),
        tenantId: '0123456789abcdef01234567',
        role: 'admin',
        sid: tenantA.toString(),
      },
      TEST_AUTH_CONFIG.accessTokenSecret,
      60,
    );
    expect(errorCode(await me(ghost))).toBe('TOKEN_INVALID');
  });

  it('a platform token is rejected on tenant routes', async () => {
    const platformToken = signPlatformAccessToken(
      { adminId: tenantA.toString(), tokenVersion: 0 },
      TEST_AUTH_CONFIG.platformTokenSecret,
      60,
    );
    const res = await me(platformToken);
    expect(res.status).toBe(401);
    expect(errorCode(res)).toBe('TOKEN_INVALID');
  });

  it('roleGuard allows listed roles only', async () => {
    const guarded = express();
    guarded.get(
      '/admin-only',
      requireAuth(TEST_AUTH_CONFIG.accessTokenSecret),
      roleGuard('admin'),
      (_req, res) => {
        res.json({ ok: true });
      },
    );
    guarded.use(errorHandler);
    const sign = (role: UserRole) =>
      signTenantAccessToken(
        { sub: tenantA.toString(), tenantId: tenantA.toString(), role, sid: tenantA.toString() },
        TEST_AUTH_CONFIG.accessTokenSecret,
        60,
      );
    const agent = await request(guarded)
      .get('/admin-only')
      .set('Authorization', `Bearer ${sign('agent')}`);
    expect(agent.status).toBe(403);
    expect(errorCode(agent)).toBe('FORBIDDEN');
    const admin = await request(guarded)
      .get('/admin-only')
      .set('Authorization', `Bearer ${sign('admin')}`);
    expect(admin.status).toBe(200);
  });
});

// ── refresh / logout ───────────────────────────────────────────────────────
describe('refresh and logout', () => {
  it('rotates the refresh token on every refresh', async () => {
    await makeUser(tenantA, 'rotate@a.example');
    const first = await loginOk('rotate@a.example');
    const res = await refresh(first.cookie);
    expect(res.status).toBe(200);
    const second = refreshCookie(res);
    expect(second).not.toBe(first.cookie);
    expect((await me(dataOf<{ accessToken: string }>(res).accessToken)).status).toBe(200);
    expect((await refresh(second)).status).toBe(200);
  });

  it("reuse of a rotated token revokes all of that user's sessions", async () => {
    const user = await makeUser(tenantA, 'reuse@a.example');
    const deviceA = await loginOk('reuse@a.example');
    const deviceB = await loginOk('reuse@a.example');
    const rotated = refreshCookie(await refresh(deviceA.cookie));
    expect(await sessionCount(user._id)).toBe(2);
    await expireGrace(user._id); // outside the window a replay is theft, not a second tab

    const replay = await refresh(deviceA.cookie); // stolen old token
    expect(replay.status).toBe(401);
    expect(errorCode(replay)).toBe('REFRESH_TOKEN_INVALID');
    expect(await sessionCount(user._id)).toBe(0);
    expect((await refresh(rotated)).status).toBe(401);
    expect((await refresh(deviceB.cookie)).status).toBe(401);
  });

  it('two tabs refreshing at once with the same cookie both succeed (A1)', async () => {
    const user = await makeUser(tenantA, 'twotabs@a.example');
    const { cookie } = await loginOk('twotabs@a.example');
    const [tabA, tabB] = await Promise.all([refresh(cookie), refresh(cookie)]);
    expect([tabA.status, tabB.status]).toEqual([200, 200]);
    expect(refreshCookie(tabA)).not.toBe(refreshCookie(tabB));
    expect(await sessionCount(user._id)).toBe(1);
    // Whichever Set-Cookie the browser kept last, the next refresh works.
    expect((await refresh(refreshCookie(tabA))).status).toBe(200);
    expect((await refresh(refreshCookie(tabB))).status).toBe(200);
    expect(await sessionCount(user._id)).toBe(1);
  });

  it('a refresh whose response was lost can be retried with the old cookie (A1)', async () => {
    const user = await makeUser(tenantA, 'lostresponse@a.example');
    const other = await loginOk('lostresponse@a.example');
    const { cookie } = await loginOk('lostresponse@a.example');
    expect((await refresh(cookie)).status).toBe(200); // the server rotated; the reply was lost

    const retry = await refresh(cookie);
    expect(retry.status).toBe(200);
    expect((await me(dataOf<{ accessToken: string }>(retry).accessToken)).status).toBe(200);
    const next = await refresh(refreshCookie(retry));
    expect(next.status).toBe(200);
    // Nothing was revoked: both devices are still signed in.
    expect(await sessionCount(user._id)).toBe(2);
    expect((await refresh(other.cookie)).status).toBe(200);
  });

  it('a stale copy still trips reuse detection once its grace has passed (A1)', async () => {
    const user = await makeUser(tenantA, 'stalecopy@a.example');
    const { cookie: stolen } = await loginOk('stalecopy@a.example');
    const legit = refreshCookie(await refresh(stolen));
    const later = refreshCookie(await refresh(legit));
    await expireGrace(user._id);

    expect((await refresh(stolen)).status).toBe(401);
    expect(await sessionCount(user._id)).toBe(0);
    expect((await refresh(later)).status).toBe(401);
  });

  it('the grace window never revives a revoked session (A1)', async () => {
    const user = await makeUser(tenantA, 'revokedgrace@a.example');
    const keep = await loginOk('revokedgrace@a.example');
    const gone = await loginOk('revokedgrace@a.example');
    const rotated = refreshCookie(await refresh(gone.cookie));
    const list = await request(app)
      .get('/api/v1/auth/sessions')
      .set('Authorization', `Bearer ${keep.token}`);
    const target = dataOf<{ id: string; current: boolean }[]>(list).find((s) => !s.current);
    const del = await request(app)
      .delete(`/api/v1/auth/sessions/${target?.id ?? ''}`)
      .set('Authorization', `Bearer ${keep.token}`);
    expect(del.status).toBe(200);

    // Within the window, both the old and the new cookie of the revoked session are refused,
    // and refusing them revokes nothing else.
    expect((await refresh(gone.cookie)).status).toBe(401);
    expect((await refresh(rotated)).status).toBe(401);
    expect(await sessionCount(user._id)).toBe(1);
    expect((await refresh(keep.cookie)).status).toBe(200);
  });

  it('logout with a just-rotated cookie still ends the session (A1)', async () => {
    const user = await makeUser(tenantA, 'lagginglogout@a.example');
    const { cookie } = await loginOk('lagginglogout@a.example');
    const current = refreshCookie(await refresh(cookie));
    const res = await request(app).post('/api/v1/auth/logout').set('Cookie', cookie);
    expect(res.status).toBe(200);
    expect(await sessionCount(user._id)).toBe(0);
    expect((await refresh(current)).status).toBe(401);
  });

  it('a database failure during refresh keeps the cookie, so the session survives it', async () => {
    await makeUser(tenantA, 'dbdown@a.example');
    const { cookie } = await loginOk('dbdown@a.example');
    const spy = vi.spyOn(Session, 'findOneAndUpdate').mockImplementationOnce((() => {
      throw new Error('database down');
    }) as never);
    const res = await refresh(cookie);
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(res.headers['set-cookie']).toBeUndefined();
    expect((await refresh(cookie)).status).toBe(200);
  });

  it('refresh without a cookie or with garbage is REFRESH_TOKEN_INVALID', async () => {
    expect(errorCode(await refresh())).toBe('REFRESH_TOKEN_INVALID');
    expect(errorCode(await refresh('scoop_rt=garbage'))).toBe('REFRESH_TOKEN_INVALID');
  });

  it('logout deletes the session and clears the cookie', async () => {
    const user = await makeUser(tenantA, 'logout@a.example');
    const { cookie } = await loginOk('logout@a.example');
    const res = await request(app).post('/api/v1/auth/logout').set('Cookie', cookie);
    expect(res.status).toBe(200);
    const cleared = setCookies(res).find((c) => c.startsWith('scoop_rt=')) ?? '';
    expect(cleared).toMatch(/^scoop_rt=;/);
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(await sessionCount(user._id)).toBe(0);
    expect((await refresh(cookie)).status).toBe(401);
  });
});

// ── sessions ───────────────────────────────────────────────────────────────
describe('GET / DELETE /auth/sessions', () => {
  it("lists the caller's sessions, marks the current one, and revokes another", async () => {
    await makeUser(tenantA, 'sessions@a.example');
    const older = await loginOk('sessions@a.example');
    const current = await loginOk('sessions@a.example');
    const list = await request(app)
      .get('/api/v1/auth/sessions')
      .set('Authorization', `Bearer ${current.token}`);
    expect(list.status).toBe(200);
    const sessions = dataOf<{ id: string; current: boolean }[]>(list);
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((s) => s.current)).toHaveLength(1);
    expect(JSON.stringify(sessions)).not.toMatch(/TokenHash/);

    const other = sessions.find((s) => !s.current);
    const del = await request(app)
      .delete(`/api/v1/auth/sessions/${other?.id ?? ''}`)
      .set('Authorization', `Bearer ${current.token}`);
    expect(del.status).toBe(200);
    expect((await refresh(older.cookie)).status).toBe(401);
    expect((await refresh(current.cookie)).status).toBe(200);
  });

  it('validates the session id', async () => {
    await makeUser(tenantA, 'badid@a.example');
    const { token } = await loginOk('badid@a.example');
    const res = await request(app)
      .delete('/api/v1/auth/sessions/not-an-id')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      error: { code: 'VALIDATION_ERROR', fields: { 'params.id': anyArray } },
    });
  });
});

// ── tenant isolation over HTTP ─────────────────────────────────────────────
describe('tenant isolation', () => {
  it("a tenant A token can't see or revoke tenant B data", async () => {
    await makeUser(tenantA, 'iso@a.example');
    await makeUser(tenantB, 'iso@b.example');
    const a = await loginOk('iso@a.example');
    await loginOk('iso@b.example');
    const bSession = await withoutTenantScope('test: find B session', () =>
      Session.findOne({ tenantId: tenantB }),
    );

    const profile = await me(a.token);
    expect(dataOf<{ email: string; tenant: { id: string } }>(profile)).toMatchObject({
      email: 'iso@a.example',
      tenant: { id: tenantA.toString() },
    });

    const sessions = dataOf<{ id: string }[]>(
      await request(app).get('/api/v1/auth/sessions').set('Authorization', `Bearer ${a.token}`),
    );
    expect(sessions.map((s) => s.id)).not.toContain(bSession?.id);

    const del = await request(app)
      .delete(`/api/v1/auth/sessions/${bSession?.id ?? ''}`)
      .set('Authorization', `Bearer ${a.token}`);
    expect(del.status).toBe(404);
    expect(errorCode(del)).toBe('NOT_FOUND');
    expect(
      await withoutTenantScope('test', () => Session.exists({ _id: bSession?._id })),
    ).toBeTruthy();
  });
});

// ── suspended tenant ───────────────────────────────────────────────────────
describe('suspended tenant (AUTH-9)', () => {
  it('blocks access tokens, login and refresh with TENANT_SUSPENDED', async () => {
    const tenant = await Tenant.create({ name: 'Paused', slug: 'paused' });
    await makeUser(tenant._id, 'user@paused.example');
    const { token, cookie } = await loginOk('user@paused.example');

    await Tenant.updateOne({ _id: tenant._id }, { $set: { status: 'suspended' } });
    for (const res of [
      await me(token),
      await login('user@paused.example'),
      await refresh(cookie),
    ]) {
      expect(res.status).toBe(403);
      expect(errorCode(res)).toBe('TENANT_SUSPENDED');
    }
  });
});

// ── invites ────────────────────────────────────────────────────────────────
describe('POST /auth/accept-invite', () => {
  const inviteMails: MailMessage[] = [];
  const service = createAuthService({
    config: TEST_AUTH_CONFIG,
    mailer: {
      send(m) {
        inviteMails.push(m);
        return Promise.resolve();
      },
    },
  });

  async function invite(email: string): Promise<{ user: UserDocument; token: string }> {
    const user = await makeUser(tenantA, email, { status: 'invited', password: null });
    await runWithTenant({ tenantId: tenantA.toString(), userId: null, role: 'system' }, () =>
      service.sendInvite({ user, tenantName: 'Tenant A', invitedBy: null }),
    );
    return { user, token: tokenFromMail(inviteMails.at(-1)) };
  }

  it('sets the name and password, activates the user, and works only once', async () => {
    const { token } = await invite('invitee@a.example');
    expect(inviteMails.at(-1)?.text).toContain('http://localhost:5173/accept-invite#token=');
    const stored = await withoutTenantScope('test', () =>
      Invite.findOne({ email: 'invitee@a.example' }).select('+tokenHash'),
    );
    expect(stored?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored?.tokenHash).not.toBe(token);

    const res = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token, name: 'Ira Invitee', password: 'Brand-new-password-1' });
    expect(res.status).toBe(200);
    const logged = await login('invitee@a.example', 'Brand-new-password-1');
    expect(logged.status).toBe(200);
    expect(dataOf<{ user: { name: string; status: string } }>(logged).user).toMatchObject({
      name: 'Ira Invitee',
      status: 'active',
    });

    const again = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token, name: 'X', password: 'Another-password-1' });
    expect(again.status).toBe(400);
    expect(again.body).toEqual({
      success: false,
      error: { code: 'INVALID_REQUEST', message: 'This link is invalid or has expired' },
    });
  });

  it('previews a live invite (name, email, business) without using it up', async () => {
    const { token } = await invite('preview@a.example');
    const res = await request(app).post('/api/v1/auth/invite-preview').send({ token });
    expect(res.status).toBe(200);
    const tenant = await Tenant.findById(tenantA);
    expect(dataOf<Record<string, string>>(res)).toEqual({
      name: 'preview',
      email: 'preview@a.example',
      role: 'agent',
      businessName: tenant?.name,
    });
    // The link still works afterwards.
    const accepted = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token, name: 'Pre View', password: 'Brand-new-password-1' });
    expect(accepted.status).toBe(200);
    const used = await request(app).post('/api/v1/auth/invite-preview').send({ token });
    expect(used.status).toBe(400);
    expect(errorCode(used)).toBe('INVALID_REQUEST');
    const unknown = await request(app)
      .post('/api/v1/auth/invite-preview')
      .send({ token: 'x'.repeat(43) });
    expect(errorCode(unknown)).toBe('INVALID_REQUEST');
  });

  it('rejects expired and unknown tokens with the same generic error', async () => {
    const { token } = await invite('expired-invite@a.example');
    await withoutTenantScope('test: expire invite', () =>
      Invite.updateMany(
        { email: 'expired-invite@a.example' },
        { $set: { expiresAt: new Date(Date.now() - 1000) } },
      ),
    );
    for (const t of [token, 'x'.repeat(43)]) {
      const res = await request(app)
        .post('/api/v1/auth/accept-invite')
        .send({ token: t, name: 'X', password: 'Another-password-1' });
      expect(res.status).toBe(400);
      expect(errorCode(res)).toBe('INVALID_REQUEST');
    }
  });

  it('enforces the password rules', async () => {
    const { token } = await invite('weak@a.example');
    const res = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token, name: 'Weak', password: 'short' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      error: {
        code: 'VALIDATION_ERROR',
        fields: {
          password: [
            'Must be at least 12 characters',
            'Must include an uppercase letter (A-Z)',
            'Must include a number (0-9)',
            'Must include a special character, e.g. ! @ # $ %',
          ],
        },
      },
    });
  });
});

// ── forgot / reset password ───────────────────────────────────────────────
describe('forgot and reset password', () => {
  const forgot = (email: string) =>
    request(app).post('/api/v1/auth/forgot-password').send({ email });
  const reset = (token: string, password: string) =>
    request(app).post('/api/v1/auth/reset-password').send({ token, password });

  it('answers identically whether or not the account exists (no enumeration)', async () => {
    await makeUser(tenantA, 'exists@a.example');
    const before = mails.length;
    const known = await forgot('exists@a.example');
    const unknown = await forgot('missing@a.example');
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(unknown.body).toEqual(known.body);
    await vi.waitFor(() => {
      expect(mails.length).toBe(before + 1);
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(mails.length).toBe(before + 1); // nothing sent for the unknown email
    expect(mails.at(-1)?.to).toBe('exists@a.example');
  });

  it('resets the password once, unlocks, and signs out every session', async () => {
    const user = await makeUser(tenantA, 'reset@a.example');
    const session = await loginOk('reset@a.example');
    await withoutTenantScope('test: lock', () =>
      User.updateOne({ _id: user._id }, { $set: { lockUntil: new Date(Date.now() + 60_000) } }),
    );

    const before = mails.length;
    await forgot('reset@a.example');
    await vi.waitFor(() => {
      expect(mails.length).toBe(before + 1);
    });
    const token = tokenFromMail(mails.at(-1));
    expect(mails.at(-1)?.text).toContain('http://localhost:5173/reset-password#token=');

    expect((await reset(token, 'A-fresh-password-1')).status).toBe(200);
    expect((await login('reset@a.example')).status).toBe(401);
    expect((await login('reset@a.example', 'A-fresh-password-1')).status).toBe(200);
    expect((await refresh(session.cookie)).status).toBe(401);

    const reused = await reset(token, 'Yet-another-password-1');
    expect(reused.status).toBe(400);
    expect(errorCode(reused)).toBe('INVALID_REQUEST');
  });

  it('rejects an expired reset token', async () => {
    await makeUser(tenantA, 'late@a.example');
    const before = mails.length;
    await forgot('late@a.example');
    await vi.waitFor(() => {
      expect(mails.length).toBe(before + 1);
    });
    const token = tokenFromMail(mails.at(-1));
    await withoutTenantScope('test: expire reset', () =>
      PasswordReset.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } }),
    );
    expect(errorCode(await reset(token, 'A-fresh-password-1'))).toBe('INVALID_REQUEST');
  });
});

// ── rate limit ─────────────────────────────────────────────────────────────
describe('auth rate limit', () => {
  it('allows 10 credential requests per minute per IP on /api/v1/auth, then 429', async () => {
    const limited = createTestApp({ rateLimits: {} }).app;
    for (let i = 0; i < 10; i += 1) {
      const res = await request(limited)
        .post('/api/v1/auth/login')
        .send({ email: `unknown${String(i)}@a.example`, password: 'wrong-password' });
      expect(res.status).toBe(401);
    }
    const res = await request(limited)
      .post('/api/v1/auth/login')
      .send({ email: 'unknown@a.example', password: 'wrong-password' });
    expect(res.status).toBe(429);
    expect(errorCode(res)).toBe('RATE_LIMIT_EXCEEDED');
  });

  it('keeps logout out of the credential budget (session upkeep has its own limit)', async () => {
    const limited = createTestApp({ rateLimits: {} }).app;
    for (let i = 0; i < 15; i += 1) {
      expect((await request(limited).post('/api/v1/auth/logout')).status).toBe(200);
    }
  });
});

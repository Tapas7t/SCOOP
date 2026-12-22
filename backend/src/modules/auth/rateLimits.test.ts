// Rate limits for people who share one office IP (audit finding H1): session refresh is
// counted per live session, signed-in API traffic per user, and credential checks stay strict
// per IP. Sessions are created through a high-limit app; the limits are tested on apps with
// the production values, so only the requests under test count.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf, makeMember, makeTenant, type TestUser } from '../../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp } from '../../test/testApp.js';
import type { TenantDocument } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import { runWithTenant } from '../../db/tenantContext.js';
import { hashPassword } from './password.js';

const PASSWORD = 'office-network-password';
const { app: setupApp } = createTestApp();

/** Production limits, except where a test lowers one to keep it short. */
const productionApp = (rateLimits: Record<string, number> = {}) =>
  createTestApp({ rateLimits }).app;

let tenant: TenantDocument;
const colleagues: { email: string; member: TestUser }[] = [];

function setCookies(res: request.Response): string[] {
  const raw: unknown = res.headers['set-cookie'];
  return Array.isArray(raw) ? raw.map(String) : [];
}

/** The `scoop_rt=<value>` pair from a response, or null when none was set. */
function refreshCookie(res: request.Response): string | null {
  const pair = setCookies(res)
    .find((c) => c.startsWith('scoop_rt='))
    ?.split(';')[0];
  return pair === undefined || pair === 'scoop_rt=' ? null : pair;
}

function errorCode(res: request.Response): string | undefined {
  return (res.body as { error?: { code?: string } }).error?.code;
}

/** Logs in through the high-limit app; returns the refresh cookie. */
async function signIn(email: string): Promise<string> {
  const res = await request(setupApp)
    .post('/api/v1/auth/login')
    .send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  const cookie = refreshCookie(res);
  if (cookie === null) throw new Error('login set no refresh cookie');
  return cookie;
}

const refresh = (app: ReturnType<typeof productionApp>, cookie: string) =>
  request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);

beforeAll(async () => {
  await startMemoryMongo();
  tenant = await makeTenant('Shared Office Co');
  const passwordHash = await hashPassword(PASSWORD);
  for (let i = 0; i < 12; i += 1) {
    const email = `agent${String(i)}@office.example`;
    const member = await makeMember(tenant, email, 'agent');
    await runWithTenant({ tenantId: tenant.id, userId: null, role: 'system' }, () =>
      User.updateOne({ _id: member.user._id }, { $set: { passwordHash } }),
    );
    colleagues.push({ email, member });
  }
}, 180_000);

afterAll(stopMemoryMongo);

describe('session refresh from a shared office IP', () => {
  it('lets many colleagues behind one IP refresh without using up each other’s budget', async () => {
    const limited = productionApp();
    // 12 people, 3 refreshes each (page loads, new tabs): 36 from one IP, where the old
    // design allowed 10 per minute for the whole office.
    for (const { email } of colleagues) {
      let cookie = await signIn(email);
      for (let i = 0; i < 3; i += 1) {
        const res = await refresh(limited, cookie);
        expect(res.status).toBe(200);
        cookie = refreshCookie(res) ?? cookie;
      }
    }
  });

  it('limits repeated refreshes of ONE session (per session, across token rotation)', async () => {
    const limited = productionApp({ refreshPerSessionPerMinute: 5 });
    let cookie = await signIn(colleagues[0]?.email ?? '');
    for (let i = 0; i < 5; i += 1) {
      const res = await refresh(limited, cookie);
      expect(res.status).toBe(200);
      cookie = refreshCookie(res) ?? cookie; // a new token each time: still the same session
    }
    const blocked = await refresh(limited, cookie);
    expect(blocked.status).toBe(429);
    expect(errorCode(blocked)).toBe('RATE_LIMIT_EXCEEDED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    // A rate-limited refresh is not a failed one: the session and its cookie are kept.
    expect(setCookies(blocked).some((c) => c.startsWith('scoop_rt='))).toBe(false);

    // A colleague on the same IP is unaffected.
    const other = await refresh(limited, await signIn(colleagues[1]?.email ?? ''));
    expect(other.status).toBe(200);
  });

  it('counts unknown tokens against the IP with the strict budget: a new random token per try does not help', async () => {
    const limited = productionApp();
    for (let i = 0; i < 10; i += 1) {
      const res = await refresh(limited, `scoop_rt=random-guess-${String(i)}-aaaaaaaaaaaaaaaa`);
      expect(res.status).toBe(401);
      expect(errorCode(res)).toBe('REFRESH_TOKEN_INVALID');
    }
    const blocked = await refresh(limited, 'scoop_rt=yet-another-guess-aaaaaaaaaaaaaaaa');
    expect(blocked.status).toBe(429);
    // No cookie at all counts there too.
    expect((await request(limited).post('/api/v1/auth/refresh')).status).toBe(429);
    // Someone guessing on the office IP can't lock colleagues out of their real sessions.
    expect((await refresh(limited, await signIn(colleagues[2]?.email ?? ''))).status).toBe(200);
  });

  it('keeps revoked tokens rejected, and they are counted as unknown (no session budget)', async () => {
    const limited = productionApp({ unknownRefreshPerMinute: 3 });
    const cookie = await signIn(colleagues[3]?.email ?? '');
    expect((await request(setupApp).post('/api/v1/auth/logout').set('Cookie', cookie)).status).toBe(
      200,
    );
    for (let i = 0; i < 3; i += 1) {
      const res = await refresh(limited, cookie);
      expect(res.status).toBe(401);
      expect(errorCode(res)).toBe('REFRESH_TOKEN_INVALID');
    }
    expect((await refresh(limited, cookie)).status).toBe(429);
  });

  it('caps all session upkeep from one IP, however many sessions share it', async () => {
    const limited = productionApp({ sessionTrafficPerIpPerMinute: 4 });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const res = await refresh(limited, await signIn(colleagues[4 + i]?.email ?? ''));
      statuses.push(res.status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 429]);
  });
});

describe('credential checks stay strict per IP', () => {
  it('allows 10 login attempts per minute per IP, then 429, whatever the refresh traffic', async () => {
    const limited = productionApp();
    // Refreshes no longer spend the login budget.
    let cookie = await signIn(colleagues[9]?.email ?? '');
    for (let i = 0; i < 15; i += 1) {
      const res = await refresh(limited, cookie);
      expect(res.status).toBe(200);
      cookie = refreshCookie(res) ?? cookie;
    }
    for (let i = 0; i < 10; i += 1) {
      const res = await request(limited)
        .post('/api/v1/auth/login')
        .send({ email: `nobody${String(i)}@office.example`, password: 'wrong-password' });
      expect(res.status).toBe(401);
    }
    const blocked = await request(limited)
      .post('/api/v1/auth/login')
      .send({ email: colleagues[9]?.email, password: PASSWORD });
    expect(blocked.status).toBe(429);
    expect(errorCode(blocked)).toBe('RATE_LIMIT_EXCEEDED');
  });

  it('shares that strict budget with password reset and the other public auth routes', async () => {
    const limited = productionApp();
    for (let i = 0; i < 5; i += 1) {
      const res = await request(limited)
        .post('/api/v1/auth/forgot-password')
        .send({ email: `x${String(i)}@office.example` });
      expect(res.status).toBe(200);
    }
    for (let i = 0; i < 5; i += 1) {
      const res = await request(limited)
        .post('/api/v1/auth/reset-password')
        .send({ token: 'not-a-real-token-aaaaaaaaaaaa', password: 'A-new-password-1' });
      expect(res.status).toBe(400);
      // Past validation: it is the token that is refused.
      expect(errorOf(res).code).toBe('INVALID_REQUEST');
      expect(errorOf(res).fields).toBeUndefined();
    }
    const blocked = await request(limited)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'y@o.example' });
    expect(blocked.status).toBe(429);
    expect(errorOf(blocked).code).toBe('RATE_LIMIT_EXCEEDED');
    expect((await request(limited).post('/api/v1/auth/signup').send({})).status).toBe(429);
  });

  it('applies the strict limit to any path that is not exactly a session route', async () => {
    const limited = productionApp({ authPerMinute: 2 });
    // A trailing slash still reaches the refresh handler, but is not exempt.
    expect((await request(limited).post('/api/v1/auth/refresh/')).status).toBe(401);
    expect((await request(limited).post('/api/v1/auth/refresh/')).status).toBe(401);
    expect((await request(limited).post('/api/v1/auth/refresh/')).status).toBe(429);
  });

  it('limits change-password checks per signed-in user', async () => {
    const limited = productionApp({ authPerMinute: 3 });
    const { member } = colleagues[10] ?? { member: undefined };
    const other = colleagues[11]?.member;
    if (!member || !other) throw new Error('fixtures missing');
    const attempt = (who: TestUser) =>
      request(limited)
        .post('/api/v1/auth/change-password')
        .set(who.headers)
        .send({ currentPassword: 'not-my-password', newPassword: 'Another-password-1' });
    // Past validation: it is the current password that is wrong, and only that.
    const expectWrongPassword = (res: request.Response) => {
      expect(res.status).toBe(400);
      expect(errorOf(res).fields).toEqual({
        currentPassword: ['This is not your current password'],
      });
    };
    for (let i = 0; i < 3; i += 1) expectWrongPassword(await attempt(member));
    const blocked = await attempt(member);
    expect(blocked.status).toBe(429);
    expect(errorOf(blocked).code).toBe('RATE_LIMIT_EXCEEDED');
    // Per user, not per IP: a colleague is unaffected.
    expectWrongPassword(await attempt(other));
  });
});

describe('global /api limit', () => {
  it('counts signed-in requests per user, so colleagues on one IP do not share a budget', async () => {
    const limited = productionApp({ apiPerMinute: 5 });
    const [a, b] = [colleagues[0]?.member, colleagues[1]?.member];
    if (!a || !b) throw new Error('fixtures missing');
    for (let i = 0; i < 5; i += 1) {
      expect((await request(limited).get('/api/v1/users/me').set(a.headers)).status).toBe(200);
    }
    const blocked = await request(limited).get('/api/v1/users/me').set(a.headers);
    expect(blocked.status).toBe(429);
    expect(errorCode(blocked)).toBe('RATE_LIMIT_EXCEEDED');
    expect((await request(limited).get('/api/v1/users/me').set(b.headers)).status).toBe(200);
  });

  it('counts forged and missing tokens against the IP, never a claimed user', async () => {
    const limited = productionApp({ apiPerMinute: 3 });
    const victim = colleagues[2]?.member;
    if (!victim) throw new Error('fixtures missing');
    // A token with the victim's id but a bad signature: counted on the IP, not the victim.
    const [header, payload] = victim.token.split('.');
    const forged = {
      Authorization: `Bearer ${String(header)}.${String(payload)}.forged-signature`,
    };
    for (let i = 0; i < 3; i += 1) {
      expect((await request(limited).get('/api/v1/users/me').set(forged)).status).toBe(401);
    }
    expect((await request(limited).get('/api/v1/users/me').set(forged)).status).toBe(429);
    expect((await request(limited).get('/api/v1/users/me')).status).toBe(429);
    // The real user's own budget is untouched.
    expect((await request(limited).get('/api/v1/users/me').set(victim.headers)).status).toBe(200);
  });

  it('keeps a per-IP ceiling over all users', async () => {
    const limited = productionApp({ apiPerIpPerMinute: 4 });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const who = colleagues[i]?.member;
      if (!who) throw new Error('fixtures missing');
      statuses.push((await request(limited).get('/api/v1/users/me').set(who.headers)).status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 429]);
  });
});

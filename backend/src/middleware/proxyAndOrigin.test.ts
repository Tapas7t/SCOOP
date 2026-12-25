// Batch A: reverse-proxy trust (which address is the client's) and the Origin check on the
// refresh cookie routes.
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { effectiveTrustProxyHops } from '../app.js';
import { errorHandler } from './errorHandler.js';
import { allowedOriginOnly } from './security.js';
import { hashPassword } from '../modules/auth/password.js';
import type { TenantDocument } from '../modules/tenants/tenant.model.js';
import { User } from '../modules/users/user.model.js';
import { errorOf, inTenant, makeMember, makeTenant } from '../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../test/memoryMongo.js';
import { ALLOWED_ORIGIN, createTestApp } from '../test/testApp.js';

const PASSWORD = 'proxy-origin-password';
let tenant: TenantDocument;
let counter = 0;

async function userWithPassword(): Promise<string> {
  counter += 1;
  const email = `proxy${String(counter)}@po.example`;
  const member = await makeMember(tenant, email, 'agent');
  const passwordHash = await hashPassword(PASSWORD);
  await inTenant(tenant, () =>
    User.updateOne({ _id: member.user._id }, { $set: { passwordHash } }),
  );
  return email;
}

function cookieOf(res: request.Response): string {
  const raw: unknown = res.headers['set-cookie'];
  const pair = (Array.isArray(raw) ? raw.map(String) : [])
    .find((c) => c.startsWith('scoop_rt='))
    ?.split(';')[0];
  if (pair === undefined) throw new Error('no refresh cookie');
  return pair;
}

function setsCookie(res: request.Response): boolean {
  const raw: unknown = res.headers['set-cookie'];
  return Array.isArray(raw) && raw.length > 0;
}

/** Signs in through `app` with the given X-Forwarded-For, then reads the IP the session got. */
async function recordedIp(app: ReturnType<typeof createTestApp>['app'], forwardedFor?: string) {
  const email = await userWithPassword();
  const login = request(app).post('/api/v1/auth/login');
  if (forwardedFor !== undefined) void login.set('X-Forwarded-For', forwardedFor);
  const res = await login.send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  const token = (res.body as { data: { accessToken: string } }).data.accessToken;
  const sessions = await request(app)
    .get('/api/v1/auth/sessions')
    .set('Authorization', `Bearer ${token}`);
  expect(sessions.status).toBe(200);
  // The fixture user has a session of its own; this sign-in's is the current one.
  const list = (sessions.body as { data: { ip: string | null; current: boolean }[] }).data;
  const current = list.filter((s) => s.current);
  expect(current).toHaveLength(1);
  return current[0]?.ip;
}

const LOOPBACK = /^(::ffff:)?127\.0\.0\.1$|^::1$/;

beforeAll(async () => {
  await startMemoryMongo();
  tenant = await makeTenant('Proxy Origin Co');
}, 180_000);

afterAll(stopMemoryMongo);

describe('trust proxy hop count', () => {
  it('defaults to 1 in production and 0 elsewhere', () => {
    expect(effectiveTrustProxyHops({ nodeEnv: 'production' })).toBe(1);
    expect(effectiveTrustProxyHops({ nodeEnv: 'development' })).toBe(0);
    expect(effectiveTrustProxyHops({ nodeEnv: 'test' })).toBe(0);
    expect(effectiveTrustProxyHops({ nodeEnv: 'production', trustProxyHops: 2 })).toBe(2);
    expect(effectiveTrustProxyHops({ nodeEnv: 'production', trustProxyHops: 0 })).toBe(0);
  });

  it('refuses a malformed hop count instead of guessing', () => {
    for (const bad of [-1, 6, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => effectiveTrustProxyHops({ nodeEnv: 'production', trustProxyHops: bad })).toThrow(
        'trustProxyHops',
      );
      expect(() => createTestApp({ trustProxyHops: bad })).toThrow('trustProxyHops');
    }
  });

  it('0 hops: X-Forwarded-For is ignored; the socket address is the client', async () => {
    const { app } = createTestApp({ trustProxyHops: 0 });
    expect(await recordedIp(app, '203.0.113.7')).toMatch(LOOPBACK);
  });

  it('1 hop: the address the proxy appended is the client; earlier entries are ignored', async () => {
    const { app } = createTestApp({ trustProxyHops: 1 });
    expect(await recordedIp(app, '203.0.113.7')).toBe('203.0.113.7');
    // A client that sends its own X-Forwarded-For can't choose its address: the proxy appends
    // the real one, and only that last entry is trusted.
    expect(await recordedIp(app, '6.6.6.6, 198.51.100.4, 203.0.113.9')).toBe('203.0.113.9');
  });

  it('2 hops (e.g. a CDN in front of the host proxy): the second entry from the right', async () => {
    const { app } = createTestApp({ trustProxyHops: 2 });
    expect(await recordedIp(app, '6.6.6.6, 203.0.113.20, 198.51.100.1')).toBe('203.0.113.20');
  });

  it('a chain shorter than the hop count falls back to the nearest untrusted address', async () => {
    const { app } = createTestApp({ trustProxyHops: 2 });
    expect(await recordedIp(app)).toMatch(LOOPBACK); // no header: the socket address
  });

  it('rate limits follow the trusted address, so spoofed entries can’t buy a fresh budget', async () => {
    // One hop trusted, 2 credential checks per minute per IP.
    const { app } = createTestApp({
      trustProxyHops: 1,
      rateLimits: { authPerMinute: 2, apiPerMinute: 100_000, apiPerIpPerMinute: 100_000 },
    });
    const attempt = (forwardedFor: string) =>
      request(app)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', forwardedFor)
        .send({ email: 'nobody@po.example', password: 'wrong-password' });
    // Same real client (last hop), different spoofed prefixes: one bucket.
    expect((await attempt('1.1.1.1, 203.0.113.50')).status).toBe(401);
    expect((await attempt('2.2.2.2, 203.0.113.50')).status).toBe(401);
    expect((await attempt('3.3.3.3, 203.0.113.50')).status).toBe(429);
    // A different real client has its own budget.
    expect((await attempt('203.0.113.51')).status).toBe(401);
  });
});

describe('Origin check on the refresh cookie routes', () => {
  const { app } = createTestApp();

  async function signIn() {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: await userWithPassword(), password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieOf(res);
  }

  const refresh = (cookie: string, origin?: string) => {
    const req = request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);
    return origin === undefined ? req : req.set('Origin', origin);
  };
  const logout = (cookie: string, origin?: string) => {
    const req = request(app).post('/api/v1/auth/logout').set('Cookie', cookie);
    return origin === undefined ? req : req.set('Origin', origin);
  };

  it('the SPA’s own origin can refresh and log out', async () => {
    const cookie = await signIn();
    const refreshed = await refresh(cookie, ALLOWED_ORIGIN);
    expect(refreshed.status).toBe(200);
    expect((await logout(cookieOf(refreshed), ALLOWED_ORIGIN)).status).toBe(200);
  });

  it('another origin (a sibling subdomain, another site, "null") gets 403 and changes nothing', async () => {
    const cookie = await signIn();
    for (const origin of [
      'https://evil.example.com',
      'http://localhost:5174', // same host, another port: a different origin
      'null', // sandboxed frames and file: pages
      `${ALLOWED_ORIGIN}.evil.example`, // prefix trick
    ]) {
      for (const send of [refresh, logout]) {
        const res = await send(cookie, origin);
        expect(res.status, origin).toBe(403);
        expect(errorOf(res).code).toBe('FORBIDDEN');
        expect(setsCookie(res), origin).toBe(false); // the cookie is neither rotated nor cleared
      }
    }
    // The session survived every refused logout, and its cookie was never rotated.
    expect((await refresh(cookie, ALLOWED_ORIGIN)).status).toBe(200);
  });

  it('no Origin (not a browser, so no victim’s cookie) is still served', async () => {
    const cookie = await signIn();
    const refreshed = await refresh(cookie);
    expect(refreshed.status).toBe(200);
    expect((await logout(cookieOf(refreshed))).status).toBe(200);
  });

  it('the route-level check holds on its own, whatever the global CORS settings', async () => {
    // End to end, the global CORS check (corsOptions) answers first. The cookie routes keep
    // their own check so they never depend on it: exercised here without CORS in front.
    const bare = express();
    bare.post('/refresh', allowedOriginOnly([ALLOWED_ORIGIN]), (_req, res) => {
      res.json({ ok: true });
    });
    bare.use(errorHandler);
    expect((await request(bare).post('/refresh').set('Origin', ALLOWED_ORIGIN)).status).toBe(200);
    expect((await request(bare).post('/refresh')).status).toBe(200); // no Origin: not a browser
    for (const origin of ['https://evil.example.com', 'null', `${ALLOWED_ORIGIN}.evil.example`]) {
      const res = await request(bare).post('/refresh').set('Origin', origin);
      expect(res.status, origin).toBe(403);
      expect(errorOf(res).code).toBe('FORBIDDEN');
    }
  });
});

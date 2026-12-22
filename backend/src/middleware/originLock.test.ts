// Zero-cost deployment C2 / C6: the origin lock and no-store. Requests that didn't come through
// the web app's proxy (no secret header) must not reach CORS, parsing, rate limits or routes.
import { createHash } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { hashPassword } from '../modules/auth/password.js';
import type { TenantDocument } from '../modules/tenants/tenant.model.js';
import { User } from '../modules/users/user.model.js';
import { errorOf, inTenant, makeMember, makeTenant } from '../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../test/memoryMongo.js';
import { ALLOWED_ORIGIN, createTestApp } from '../test/testApp.js';
import { parseEnv } from '../config/envSchema.js';
import { logger } from '../utils/logger.js';
import { originLock } from './originLock.js';

/** A minimal valid production environment (placeholders only), for parsing the lock secret. */
function productionEnv(): Record<string, string> {
  return {
    NODE_ENV: 'production',
    MONGODB_URI: 'mongodb://localhost:27017/scoop_test',
    CLIENT_URL: 'https://app.example.test',
    CORS_ORIGINS: 'https://app.example.test',
    JWT_ACCESS_SECRET: 'access-'.padEnd(64, 'a'),
    JWT_REFRESH_SECRET: 'refresh-'.padEnd(64, 'r'),
    PLATFORM_JWT_SECRET: 'platform-'.padEnd(64, 'p'),
    ENCRYPTION_KEY: 'e'.repeat(64),
    EMAIL_FROM: 'noreply@example.test',
    BREVO_API_KEY: 'brevo-placeholder-key',
  };
}

const SECRET = 'current-origin-lock-secret-'.padEnd(48, 'c');
const PREVIOUS = 'previous-origin-lock-secret-'.padEnd(48, 'p');
const PASSWORD = 'origin-lock-password';

const { app } = createTestApp({ originLock: { secrets: [SECRET, PREVIOUS] } });

let tenant: TenantDocument;
let email: string;

beforeAll(async () => {
  await startMemoryMongo();
  tenant = await makeTenant('Origin Lock');
  email = 'agent@ol.example';
  const member = await makeMember(tenant, email, 'agent');
  const passwordHash = await hashPassword(PASSWORD);
  await inTenant(tenant, () =>
    User.updateOne({ _id: member.user._id }, { $set: { passwordHash } }),
  );
});

afterAll(stopMemoryMongo);
afterEach(() => {
  vi.restoreAllMocks();
});

describe('origin lock: direct requests are refused', () => {
  it('refuses an API call without the secret, before CORS and rate limits', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(403);
    expect(errorOf(res).code).toBe('FORBIDDEN');
    expect(res.headers['set-cookie']).toBeUndefined();
    // No CORS answer and no rate-limit bucket: the request stopped at the lock.
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers.ratelimit).toBeUndefined();
    expect(res.headers['ratelimit-policy']).toBeUndefined();
  });

  it('refuses a wrong, empty, short or unresolved "$NAME" secret', async () => {
    for (const value of [
      'wrong'.padEnd(48, 'w'),
      '',
      SECRET.slice(0, 20),
      '$ORIGIN_LOCK_SECRET',
      `${SECRET}x`,
    ]) {
      const res = await request(app).get('/api/v1/auth/sessions').set('X-Origin-Lock', value);
      expect(res.status, JSON.stringify(value.length)).toBe(403);
    }
  });

  it('refuses path tricks that look like the exempt routes or vary the API path', async () => {
    const paths = [
      '/API/v1/auth/sessions',
      '//api/v1/auth/sessions',
      '/%61pi/v1/auth/sessions',
      '/health/../api/v1/auth/sessions',
      '/api/v1/auth/sessions?x=/health',
      '/HEALTH',
      '/health/',
      '/ready.json',
      '/socket.io/../api/v1/auth/sessions',
      '/',
    ];
    for (const path of paths) {
      const res = await request(app).get(path);
      expect(res.status, path).toBe(403);
    }
  });

  it('only GET and HEAD of /health and /ready pass without the secret', async () => {
    expect((await request(app).get('/health')).status).toBe(200);
    expect((await request(app).head('/health')).status).toBe(200);
    // The test app reports the database as not ready: the route answered, the lock let it.
    expect((await request(app).get('/ready')).status).toBe(503);
    expect((await request(app).post('/health')).status).toBe(403);
    expect((await request(app).options('/health')).status).toBe(403);
    expect((await request(app).delete('/ready')).status).toBe(403);
  });

  it('logs why a request was refused and the supplied length, never the value', async () => {
    const cases: [string | undefined, string, number, boolean][] = [
      [undefined, 'missing', 0, false],
      ['$ORIGIN_LOCK_SECRET', 'unresolved-reference', 19, false],
      [SECRET.slice(0, 20), 'too-short', 20, false],
      ['w'.repeat(SECRET.length), 'mismatch', SECRET.length, true],
      [`${SECRET}x`, 'mismatch', SECRET.length + 1, false],
    ];
    for (const [value, reason, suppliedLength, lengthMatchesSecret] of cases) {
      const warn = vi.spyOn(logger, 'warn');
      const req = request(app).get('/api/v1/auth/sessions');
      const res = await (value === undefined ? req : req.set('X-Origin-Lock', value));
      expect(res.status).toBe(403);
      const meta = callsOf(warn).at(-1)?.[1];
      expect(meta).toMatchObject({ reason, suppliedLength, lengthMatchesSecret });
      if (value) expect(JSON.stringify(warn.mock.calls)).not.toContain(value);
      expect(JSON.stringify(warn.mock.calls)).not.toContain(SECRET);
      warn.mockRestore();
    }
  });

  it('never logs the supplied header value', async () => {
    const warn = vi.spyOn(logger, 'warn');
    const guess = 'attacker-guess-'.padEnd(48, 'g');
    await request(app).get('/api/v1/auth/sessions').set('X-Origin-Lock', guess);
    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain(guess);
  });
});

describe('origin lock: requests through the proxy work as before', () => {
  it('passes the current and the previous secret to the API', async () => {
    for (const secret of [SECRET, PREVIOUS]) {
      const res = await request(app).get('/api/v1/auth/sessions').set('X-Origin-Lock', secret);
      expect(res.status).toBe(401); // reached the route: no token
      expect(errorOf(res).code).toBe('UNAUTHORIZED');
    }
  });

  it('sign-in, refresh and logout keep their cookie and Origin rules', async () => {
    const login = await request(app)
      .post('/api/v1/auth/login')
      .set('X-Origin-Lock', SECRET)
      .send({ email, password: PASSWORD });
    expect(login.status).toBe(200);
    const raw: unknown = login.headers['set-cookie'];
    const cookie = (Array.isArray(raw) ? raw.map(String) : []).find((c) =>
      c.startsWith('scoop_rt='),
    );
    expect(cookie).toBeDefined();
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/api/v1/auth');
    const pair = cookie?.split(';')[0] ?? '';

    // A foreign Origin is still refused on the cookie routes, lock or not.
    const foreign = await request(app)
      .post('/api/v1/auth/refresh')
      .set('X-Origin-Lock', SECRET)
      .set('Origin', 'https://evil.example')
      .set('Cookie', pair);
    expect(foreign.status).toBe(403);

    const refresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('X-Origin-Lock', SECRET)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', pair);
    expect(refresh.status).toBe(200);

    // The refresh cookie without the lock: refused at the lock, the session is not rotated.
    const direct = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', pair);
    expect(direct.status).toBe(403);
  });

  it('marks every API answer no-store (C6), also errors', async () => {
    const ok = await request(app).get('/api/v1/auth/signup-options').set('X-Origin-Lock', SECRET);
    expect(ok.headers['cache-control']).toBe('no-store');
    const unauthorized = await request(app)
      .get('/api/v1/auth/sessions')
      .set('X-Origin-Lock', SECRET);
    expect(unauthorized.headers['cache-control']).toBe('no-store');
    const missing = await request(app).get('/api/v1/no-such-route').set('X-Origin-Lock', SECRET);
    expect(missing.status).toBe(404);
    expect(missing.headers['cache-control']).toBe('no-store');
  });
});

describe('origin lock: configuration', () => {
  it('refuses to start without a usable secret', () => {
    expect(() => originLock({ secrets: [] })).toThrow();
    expect(() => originLock({ secrets: ['short'] })).toThrow();
    expect(() => originLock({ secrets: ['$ORIGIN_LOCK_SECRET'.padEnd(40, 'x')] })).toThrow();
  });

  it('a secret pasted with a trailing newline on the API still matches the proxy header', async () => {
    // HTTP strips surrounding whitespace from header values, so before the schema trimmed the
    // configured secret, a pasted "secret\n" could never match what the proxy sent.
    const pasted = 'pasted-on-the-host-secret-'.padEnd(48, 'n');
    const parsed = parseEnv({ ...productionEnv(), ORIGIN_LOCK_SECRET: `${pasted}\n` });
    if (!parsed.success) throw new Error('env did not parse');
    const configured = parsed.env.ORIGIN_LOCK_SECRET ?? '';
    const locked = createTestApp({ originLock: { secrets: [configured] } }).app;
    const res = await request(locked).get('/api/v1/auth/sessions').set('X-Origin-Lock', pasted);
    expect(res.status).toBe(401); // past the lock; no session
  });

  it('without a lock configured, the API answers as before (development, tests)', async () => {
    const open = createTestApp().app;
    expect((await request(open).get('/api/v1/auth/sessions')).status).toBe(401);
  });
});

/** logger.info(message, meta) calls, typed (winston's overloads confuse the spy's type). */
function callsOf(spy: { mock: { calls: unknown[][] } }): [unknown, unknown][] {
  return spy.mock.calls.map((call) => [call[0], call[1]]);
}

describe('proxy hop diagnostic (staging only)', () => {
  const testerIp = '203.0.113.7';
  const hash = createHash('sha256').update(testerIp).digest('hex');
  const diagnostic = createTestApp({
    originLock: { secrets: [SECRET], hopDiagnostic: { expectedIpSha256: hash } },
  }).app;

  it('logs entry counts and the tester position, never an address', async () => {
    const info = vi.spyOn(logger, 'info');
    await request(diagnostic)
      .get('/api/v1/auth/signup-options')
      .set('X-Origin-Lock', SECRET)
      .set('X-Forwarded-For', `${testerIp}, 198.51.100.1, 192.0.2.9`);
    const call = callsOf(info).find(([message]) => message === 'Proxy hop diagnostic');
    expect(call?.[1]).toEqual({
      forwardedForEntries: 3,
      clientHopFromRight: 3,
      testerIpConfigured: true,
    });
    const logged = JSON.stringify(info.mock.calls);
    for (const ip of [testerIp, '198.51.100.1', '192.0.2.9']) expect(logged).not.toContain(ip);
  });

  it('logs nothing for refused requests', async () => {
    const info = vi.spyOn(logger, 'info');
    await request(diagnostic).get('/api/v1/auth/signup-options').set('X-Forwarded-For', testerIp);
    expect(callsOf(info).some(([message]) => message === 'Proxy hop diagnostic')).toBe(false);
  });
});

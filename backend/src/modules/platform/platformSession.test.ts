// POST /platform/auth/session: a page reload picks the owner's session up again from an HttpOnly
// cookie. It must never do more than the sign-in did: same token, same end, same checks.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { ALLOWED_ORIGIN, createTestApp, TEST_AUTH_CONFIG } from '../../test/testApp.js';
import { makeMember, makeTenant } from '../../test/fixtures.js';
import { totp } from '../../utils/totp.js';
import { signPlatformAccessToken } from '../auth/tokens.js';
import {
  createPlatformAdmin,
  resetPlatformMfa,
  setPlatformAdminStatus,
} from './platform.service.js';
import { PlatformAdmin } from './platformAdmin.model.js';

const PASSWORD = 'platform-session-123';
const KEY = TEST_AUTH_CONFIG.encryptionKey;
const SECRET = TEST_AUTH_CONFIG.platformTokenSecret;
const { app } = createTestApp();

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const setCookies = (res: request.Response): string[] =>
  (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
const codeOf = (res: request.Response) => (res.body as { error: { code: string } }).error.code;
const tokenOf = (res: request.Response) =>
  (res.body as { data: { accessToken: string } }).data.accessToken;

function restore(token?: string, origin: string | null = ALLOWED_ORIGIN, on = app) {
  const req = request(on).post('/api/v1/platform/auth/session');
  if (origin !== null) void req.set('Origin', origin);
  if (token !== undefined) void req.set('Cookie', `scoop_pt=${token}`);
  return req;
}

let counter = 0;
async function signIn(on = app) {
  counter += 1;
  const email = `owner${String(counter)}@session.example`;
  const { admin, mfaSecret } = await createPlatformAdmin({
    email,
    name: 'Owner',
    password: PASSWORD,
    encryptionKey: KEY,
  });
  const res = await request(on)
    .post('/api/v1/platform/auth/login')
    .send({ email, password: PASSWORD, code: totp(mfaSecret, Date.now()) });
  expect(res.status).toBe(200);
  return { id: admin.id, email, token: tokenOf(res), cookies: setCookies(res) };
}

/** Refused, and the browser is told to drop the cookie. */
async function expectOver(token: string) {
  const res = await restore(token);
  expect(res.status).toBe(401);
  expect(setCookies(res).join()).toMatch(/scoop_pt=;.*Expires=Thu, 01 Jan 1970/);
}

beforeAll(startMemoryMongo, 180_000);
afterAll(stopMemoryMongo);

describe('platform session restore', () => {
  it('sign-in sets an HttpOnly, SameSite=Strict cookie for the platform auth path only', async () => {
    const { cookies } = await signIn();
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(/^scoop_pt=/);
    expect(cookies[0]).toContain('HttpOnly');
    expect(cookies[0]).toContain('SameSite=Strict');
    expect(cookies[0]).toContain('Path=/api/v1/platform/auth;');
    expect(cookies[0]).toContain('Max-Age=900;'); // no longer than the token itself

    const secure = createTestApp({ auth: { ...TEST_AUTH_CONFIG, secureCookies: true } }).app;
    expect((await signIn(secure)).cookies[0]).toContain('Secure');
  });

  it('a reload gets the same token and the owner, without secrets, and no longer session', async () => {
    const { id, email, token } = await signIn();
    for (let reload = 0; reload < 2; reload += 1) {
      const res = await restore(token);
      expect(res.status).toBe(200);
      const { data } = res.body as {
        data: { expiresIn: number; admin: Record<string, unknown> };
      };
      expect(tokenOf(res)).toBe(token);
      expect(data.expiresIn).toBeLessThanOrEqual(900);
      expect(data.admin).toMatchObject({ email });
      expect(JSON.stringify(data.admin)).not.toMatch(/hash|mfa|tokenVersion/i);
      expect(setCookies(res)).toHaveLength(0); // nothing renewed
    }
    expect((await PlatformAdmin.findById(id))?.tokenVersion).toBe(0);
    expect((await request(app).get('/api/v1/platform/tenants').set(bearer(token))).status).toBe(
      200,
    );
  });

  it('no cookie, a made-up one or an expired one is refused', async () => {
    expect((await restore()).status).toBe(401);
    await expectOver('made-up');
    const { id } = await signIn();
    await expectOver(signPlatformAccessToken({ adminId: id, tokenVersion: 0 }, SECRET, -1));
  });

  it('is over after logout, deactivation, removal or a new authenticator key', async () => {
    const out = await signIn();
    const res = await request(app).post('/api/v1/platform/auth/logout').set(bearer(out.token));
    expect(res.status).toBe(200);
    expect(setCookies(res).join()).toMatch(/scoop_pt=;.*Path=\/api\/v1\/platform\/auth/);
    await expectOver(out.token);

    const off = await signIn();
    await setPlatformAdminStatus(off.email, 'deactivated');
    await expectOver(off.token);

    const removed = await signIn();
    await PlatformAdmin.deleteOne({ _id: removed.id });
    await expectOver(removed.token);

    const rekeyed = await signIn();
    await resetPlatformMfa(rekeyed.email, KEY);
    await expectOver(rekeyed.token);
  });

  it('refuses other sites, and business users', async () => {
    const { token } = await signIn();
    const foreign = await restore(token, 'https://evil.example');
    expect(foreign.status).toBe(403);
    expect(JSON.stringify(foreign.body)).not.toContain(token);
    const member = await makeMember(await makeTenant('Not Owner Co'), 'a@no.example', 'admin');
    await expectOver(member.token);
  });

  it('the cookie opens nothing else: platform routes still need the bearer header', async () => {
    const { token } = await signIn();
    for (const [method, path] of [
      ['get', '/tenants'],
      ['post', '/auth/logout'],
    ] as const) {
      const res = await request(app)
        [method](`/api/v1/platform${path}`)
        .set('Cookie', `scoop_pt=${token}`);
      expect(res.status).toBe(401);
      expect(codeOf(res)).toBe('UNAUTHORIZED');
    }
  });

  it('a database failure is a 500 that keeps the cookie, so the reload can be tried again', async () => {
    const { token } = await signIn();
    const spy = vi.spyOn(PlatformAdmin, 'findById').mockImplementationOnce((() => {
      throw new Error('database down');
    }) as never);
    const res = await restore(token);
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(setCookies(res)).toHaveLength(0);
    expect((await restore(token)).status).toBe(200);
  });

  it('reloads do not use up sign-in attempts, but have a limit of their own', async () => {
    const strict = createTestApp({
      rateLimits: {
        authPerMinute: 2,
        sessionTrafficPerIpPerMinute: 5,
        apiPerMinute: 1_000,
        apiPerIpPerMinute: 1_000,
      },
    }).app;
    const { token } = await signIn(strict); // attempt 1 of 2
    for (let i = 0; i < 5; i += 1) {
      expect((await restore(token, ALLOWED_ORIGIN, strict)).status).toBe(200);
    }
    const limited = await restore(token, ALLOWED_ORIGIN, strict);
    expect(limited.status).toBe(429);
    expect(setCookies(limited)).toHaveLength(0);
    await signIn(strict); // attempt 2 still available
  });
});

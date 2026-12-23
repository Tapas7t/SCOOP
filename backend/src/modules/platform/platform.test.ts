import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runWithTenant, withoutTenantScope } from '../../db/tenantContext.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp, TEST_AUTH_CONFIG, tokenFromMail } from '../../test/testApp.js';
import { AppError } from '../../utils/AppError.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { Session } from '../auth/session.model.js';
import { Tenant } from '../tenants/tenant.model.js';
import { createPlatformAdmin, resetPlatformMfa, slugify } from './platform.service.js';
import { PlatformAdmin } from './platformAdmin.model.js';
import { hashPassword } from '../auth/password.js';
import { stepAt, totp, TOTP_STEP_SECONDS } from '../../utils/totp.js';

const OWNER_EMAIL = 'owner@scoop.example';
const OWNER_PASSWORD = 'platform-password-123';
const { app, mails } = createTestApp();

let platformToken: string;

/** Asymmetric matcher, typed unknown so it can sit inside typed object literals. */
const anyArray: unknown = expect.any(Array);

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- typed view of a JSON body
function dataOf<T>(res: request.Response): T {
  return (res.body as { data: T }).data;
}
function errorCode(res: request.Response): string | undefined {
  return (res.body as { error?: { code?: string } }).error?.code;
}
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Each owner's authenticator key, and the last 30-second step a test used for them. */
const mfa = new Map<string, { secret: string; lastStep: number }>();
const KEY = TEST_AUTH_CONFIG.encryptionKey;

/** The authenticator code for the next unused step (the server refuses a code twice). */
function nextCode(email: string): string {
  const entry = mfa.get(email.trim().toLowerCase());
  if (!entry) return '000000';
  const step = Math.max(stepAt(Date.now()), entry.lastStep + 1);
  entry.lastStep = step;
  return totp(entry.secret, step * TOTP_STEP_SECONDS * 1000);
}

async function makeOwner(email: string, name: string, password: string) {
  const { mfaSecret } = await createPlatformAdmin({ email, name, password, encryptionKey: KEY });
  mfa.set(email, { secret: mfaSecret, lastStep: 0 });
}

const platformLogin = (email: string, password: string, code = nextCode(email)) =>
  request(app).post('/api/v1/platform/auth/login').send({ email, password, code });

function createTenant(body: Record<string, unknown>, token = platformToken) {
  return request(app).post('/api/v1/platform/tenants').set(auth(token)).send(body);
}

/** Accepts the latest invite email and logs the new admin in. */
async function acceptLatestInviteAndLogin(email: string, password = 'Admin-password-1') {
  const token = tokenFromMail(mails.at(-1));
  const accepted = await request(app)
    .post('/api/v1/auth/accept-invite')
    .send({ token, name: 'First Admin', password });
  expect(accepted.status).toBe(200);
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return dataOf<{ accessToken: string }>(res).accessToken;
}

beforeAll(async () => {
  await startMemoryMongo();
  await makeOwner(OWNER_EMAIL, 'Owner', OWNER_PASSWORD);
  const res = await platformLogin(OWNER_EMAIL, OWNER_PASSWORD);
  platformToken = dataOf<{ accessToken: string }>(res).accessToken;
}, 180_000);

afterAll(async () => {
  await stopMemoryMongo();
});

describe('platform login', () => {
  it('logs in, hides secrets, and audits the login with no tenant', async () => {
    const res = await platformLogin(' Owner@Scoop.example ', OWNER_PASSWORD);
    expect(res.status).toBe(200);
    const data = dataOf<{ accessToken: string; admin: Record<string, unknown> }>(res);
    expect(data.admin).toMatchObject({ email: OWNER_EMAIL });
    for (const field of ['passwordHash', 'mfaSecret', 'mfaLastStep', 'failedLogins', 'lockUntil']) {
      expect(data.admin).not.toHaveProperty(field);
    }
    const entry = await withoutTenantScope('test', () =>
      AuditLog.findOne({ action: 'platform.login' }),
    );
    expect(entry).toMatchObject({ actorType: 'platform', tenantId: null });
  });

  it('gives a generic error for a wrong password or unknown email', async () => {
    for (const res of [
      await platformLogin(OWNER_EMAIL, 'wrong-password-123'),
      await platformLogin('nobody@scoop.example', 'wrong-password-123'),
    ]) {
      expect(res.status).toBe(401);
      expect(errorCode(res)).toBe('INVALID_CREDENTIALS');
    }
  });

  it('locks after 5 failures', async () => {
    await makeOwner('second@scoop.example', 'Second', 'second-password-123');
    for (let i = 1; i <= 4; i += 1) {
      expect((await platformLogin('second@scoop.example', 'nope-nope-nope')).status).toBe(401);
    }
    expect((await platformLogin('second@scoop.example', 'nope-nope-nope')).status).toBe(423);
    expect((await platformLogin('second@scoop.example', 'second-password-123')).status).toBe(423);
  });

  it('requires the authenticator code: wrong, missing, replayed or old codes are refused', async () => {
    const owner = mfa.get(OWNER_EMAIL);
    if (!owner) throw new Error('no owner');
    // Stored sealed, never as the plain key.
    const stored = await PlatformAdmin.findOne({ email: OWNER_EMAIL }).select('+mfaSecret');
    expect(stored?.mfaSecret).toMatch(/^v1:/);
    expect(stored?.mfaSecret).not.toContain(owner.secret);

    const missing = await request(app)
      .post('/api/v1/platform/auth/login')
      .send({ email: OWNER_EMAIL, password: OWNER_PASSWORD });
    expect(missing.status).toBe(400);

    const wrong = await platformLogin(OWNER_EMAIL, OWNER_PASSWORD, '000000');
    expect(wrong.status).toBe(401);
    expect(errorCode(wrong)).toBe('INVALID_CREDENTIALS');

    const old = totp(owner.secret, Date.now() - 5 * 60_000);
    expect((await platformLogin(OWNER_EMAIL, OWNER_PASSWORD, old)).status).toBe(401);

    // Earlier tests used this window's steps; start clean so "now" is unused.
    await PlatformAdmin.updateOne({ email: OWNER_EMAIL }, { $set: { mfaLastStep: null } });
    owner.lastStep = stepAt(Date.now()) - 1;
    const code = nextCode(OWNER_EMAIL);
    expect((await platformLogin(OWNER_EMAIL, OWNER_PASSWORD, code)).status).toBe(200);
    // The same code again (replay) is refused.
    expect((await platformLogin(OWNER_EMAIL, OWNER_PASSWORD, code)).status).toBe(401);
    // A right password with wrong codes counts towards the lockout: reset the counter.
    await PlatformAdmin.updateOne({ email: OWNER_EMAIL }, { $set: { failedLogins: 0 } });
  });

  it('refuses an owner with no authenticator set up, until the key is reset', async () => {
    await PlatformAdmin.create({
      email: 'legacy@scoop.example',
      name: 'Legacy',
      passwordHash: await hashPassword('legacy-password-123'),
    });
    const res = await platformLogin('legacy@scoop.example', 'legacy-password-123', '123456');
    expect(res.status).toBe(403);
    expect(errorCode(res)).toBe('MFA_SETUP_REQUIRED');
    // Wrong password first: still the generic error (no hint the account exists).
    const wrongPassword = await platformLogin('legacy@scoop.example', 'nope-nope-nope', '123456');
    expect(errorCode(wrongPassword)).toBe('INVALID_CREDENTIALS');

    const secret = await resetPlatformMfa('legacy@scoop.example', KEY);
    mfa.set('legacy@scoop.example', { secret, lastStep: 0 });
    expect((await platformLogin('legacy@scoop.example', 'legacy-password-123')).status).toBe(200);
  });

  it('createPlatformAdmin refuses a duplicate email', async () => {
    await expect(
      createPlatformAdmin({
        email: OWNER_EMAIL,
        name: 'Dup',
        password: 'whatever-password',
        encryptionKey: KEY,
      }),
    ).rejects.toBeInstanceOf(AppError);
  });
});

describe('token separation', () => {
  it('rejects tenant tokens on platform routes and platform tokens on tenant routes', async () => {
    await createTenant({
      name: 'Separation Co',
      adminEmail: 'admin@sep.example',
      adminName: 'Sam',
    });
    const tenantToken = await acceptLatestInviteAndLogin('admin@sep.example');

    const onPlatform = await request(app).get('/api/v1/platform/tenants').set(auth(tenantToken));
    expect(onPlatform.status).toBe(401);
    expect(errorCode(onPlatform)).toBe('TOKEN_INVALID');

    const onTenant = await request(app).get('/api/v1/users/me').set(auth(platformToken));
    expect(onTenant.status).toBe(401);
    expect(errorCode(onTenant)).toBe('TOKEN_INVALID');

    const none = await request(app).get('/api/v1/platform/tenants');
    expect(errorCode(none)).toBe('UNAUTHORIZED');
  });
});

describe('POST /platform/tenants', () => {
  it('creates the tenant and an invited admin, sends the invite, and audits it', async () => {
    const before = mails.length;
    const res = await createTenant({
      name: 'Acme Realty',
      adminEmail: 'Asha@Acme.example',
      adminName: 'Asha Mehta',
    });
    expect(res.status).toBe(201);
    const data = dataOf<{
      tenant: { id: string; slug: string; timezone: string; status: string };
      admin: { email: string; role: string; status: string };
      inviteEmailSent: boolean;
    }>(res);
    expect(data.tenant).toMatchObject({
      slug: 'acme-realty',
      timezone: 'Asia/Kolkata',
      status: 'active',
    });
    expect(data.admin).toEqual(
      expect.objectContaining({ email: 'asha@acme.example', role: 'admin', status: 'invited' }),
    );
    expect(data.inviteEmailSent).toBe(true);
    expect(mails).toHaveLength(before + 1);
    expect(mails.at(-1)).toMatchObject({ to: 'asha@acme.example' });
    expect(mails.at(-1)?.text).toContain('Acme Realty');

    const entry = await withoutTenantScope('test', () =>
      AuditLog.findOne({ action: 'tenant.create', tenantId: data.tenant.id }),
    );
    expect(entry).toMatchObject({ actorType: 'platform', target: { type: 'tenant' } });
    expect(JSON.stringify(entry?.meta)).not.toContain('asha@'); // no emails in audit meta

    const adminToken = await acceptLatestInviteAndLogin('asha@acme.example');
    const me = await request(app).get('/api/v1/users/me').set(auth(adminToken));
    expect(dataOf<{ role: string; tenant: { name: string } }>(me)).toMatchObject({
      role: 'admin',
      tenant: { name: 'Acme Realty' },
    });
  });

  it('makes slugs unique and refuses a taken admin email without leaving a tenant behind', async () => {
    const res = await createTenant({
      name: 'Acme Realty',
      adminEmail: 'other@acme.example',
      adminName: 'O',
    });
    expect(dataOf<{ tenant: { slug: string } }>(res).tenant.slug).toBe('acme-realty-2');

    const tenantsBefore = await Tenant.countDocuments();
    const dup = await createTenant({
      name: 'Dup Co',
      adminEmail: 'asha@acme.example',
      adminName: 'Dup',
    });
    expect(dup.status).toBe(409);
    expect(errorCode(dup)).toBe('CONFLICT');
    expect(await Tenant.countDocuments()).toBe(tenantsBefore);
  });

  it('validates the body', async () => {
    const res = await createTenant({ name: 'X', timezone: 'Mars/Olympus', adminEmail: 'bad' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      error: {
        code: 'VALIDATION_ERROR',
        fields: {
          name: anyArray,
          timezone: anyArray,
          adminEmail: anyArray,
          adminName: anyArray,
        },
      },
    });
  });

  it.each([
    [{ country: 'GB', currency: 'GBP' }, 'GB', 'GBP'],
    [{ country: 'KH', currency: 'USD' }, 'KH', 'USD'], // in use besides the riel
    [{ country: 'AE' }, 'AE', 'AED'], // the country's main currency
    [{}, 'IN', 'INR'], // callers from before the two fields existed
  ])('stores the country and currency: %o', async (sent, country, currency) => {
    const slug = `region-${country.toLowerCase()}`;
    const res = await createTenant({
      name: slug,
      adminName: 'R',
      adminEmail: `${slug}@region.example`,
      ...sent,
    });
    expect(res.status).toBe(201);
    expect(dataOf<{ tenant: object }>(res).tenant).toMatchObject({ country, currency });
    expect(await Tenant.findOne({ slug }).orFail()).toMatchObject({ country, currency });
  });

  it.each([
    [{ country: 'GB', currency: 'INR' }, 'currency'],
    [{ currency: 'USD' }, 'currency'], // no country means India
    [{ country: 'IN', currency: 'inr' }, 'currency'],
    [{ country: 'ZZ', currency: 'USD' }, 'country'],
    [{ country: 'India', currency: 'INR' }, 'country'],
  ])('refuses %o and creates nothing', async (sent, field) => {
    const before = await Tenant.countDocuments();
    const res = await createTenant({
      name: 'Bad Region',
      adminName: 'R',
      adminEmail: 'bad@region.example',
      ...sent,
    });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: { fields: { [field]: anyArray } } });
    expect(await Tenant.countDocuments()).toBe(before);
  });

  it('slugify handles accents, symbols and empty names', () => {
    expect(slugify('  Café Délice & Co!! ')).toBe('cafe-delice-co');
    expect(slugify('!!!')).toBe('business');
  });
});

describe('GET /platform/tenants', () => {
  it('lists tenants with user counts and pagination', async () => {
    const res = await request(app).get('/api/v1/platform/tenants?limit=2').set(auth(platformToken));
    expect(res.status).toBe(200);
    const body = res.body as {
      data: { slug: string; userCounts: Record<string, number> }[];
      pagination: { total: number; page: number; limit: number; totalPages: number };
    };
    expect(body.data).toHaveLength(2);
    expect(body.pagination).toMatchObject({ page: 1, limit: 2 });
    expect(body.pagination.total).toBeGreaterThanOrEqual(3);

    const all = await request(app)
      .get('/api/v1/platform/tenants?limit=100')
      .set(auth(platformToken));
    const acme = (all.body as typeof body).data.find((t) => t.slug === 'acme-realty');
    expect(acme?.userCounts).toEqual({
      total: 1,
      admins: 1,
      agents: 0,
      active: 1,
      invited: 0,
      deactivated: 0,
    });
  });

  it('validates the query', async () => {
    const res = await request(app)
      .get('/api/v1/platform/tenants?limit=500')
      .set(auth(platformToken));
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: { fields: { 'query.limit': anyArray } } });
  });

  describe('search', () => {
    interface ListBody {
      data: { name: string }[];
      pagination: { total: number; totalPages: number };
    }
    const find = async (query: Record<string, string | number>) => {
      const res = await request(app)
        .get('/api/v1/platform/tenants')
        .query(query)
        .set(auth(platformToken));
      expect(res.status).toBe(200);
      const { data, pagination } = res.body as ListBody;
      return { names: data.map((t) => t.name), ...pagination };
    };

    beforeAll(async () => {
      const createdAt = new Date('2020-01-01T00:00:00.000Z'); // all at once, older than the rest
      await Tenant.create(
        ([1, 2, 3, 4, 5] as const).map((n) => ({
          name: `Zephyr (${String(n)})`,
          slug: `zephyr-${String(n)}`,
          status: n === 5 ? ('suspended' as const) : ('active' as const),
          timezone: n === 1 ? 'Pacific/Auckland' : 'Asia/Kolkata',
          createdAt,
        })),
      );
      await Tenant.create({ name: 'Zephyr gone', slug: 'zephyr-gone', status: 'deleted' });
    });
    afterAll(async () => {
      await Tenant.deleteMany({ slug: /^zephyr-/ });
    });

    it('covers every page, and counts only what matches', async () => {
      const pages = [];
      for (const page of [1, 2, 3]) pages.push(await find({ search: 'zephyr', limit: 2, page }));
      expect(pages.map((p) => [p.total, p.totalPages, p.names.length])).toEqual([
        [5, 3, 2],
        [5, 3, 2],
        [5, 3, 1],
      ]);
      // Same creation time: still each business exactly once.
      expect(new Set(pages.flatMap((p) => p.names)).size).toBe(5);
    });

    it('combines with the status, and matches slug and time zone', async () => {
      expect((await find({ search: 'ZEPHYR', status: 'suspended' })).names).toEqual(['Zephyr (5)']);
      expect((await find({ search: 'zephyr-3' })).names).toEqual(['Zephyr (3)']);
      expect((await find({ search: 'auckland' })).names).toEqual(['Zephyr (1)']);
    });

    it('takes the text literally, and an empty one as no search', async () => {
      expect((await find({ search: 'zephyr (2)' })).names).toEqual(['Zephyr (2)']);
      expect((await find({ search: 'zeph.*' })).total).toBe(0);
      expect((await find({ search: '  ' })).total).toBe((await find({})).total);
    });

    it('is for platform owners only', async () => {
      const res = await request(app).get('/api/v1/platform/tenants?search=zephyr');
      expect(res.status).toBe(401);
    });
  });
});

describe('PATCH /platform/tenants/:id', () => {
  it('suspending revokes sessions and blocks users; activating lets them back in', async () => {
    await createTenant({
      name: 'Bright Coaching',
      adminEmail: 'kavya@bright.example',
      adminName: 'K',
    });
    const adminToken = await acceptLatestInviteAndLogin('kavya@bright.example');
    const tenant = await Tenant.findOne({ slug: 'bright-coaching' }).orFail();
    const sessions = () =>
      runWithTenant({ tenantId: tenant.id, userId: null, role: 'system' }, () =>
        Session.countDocuments(),
      );
    expect(await sessions()).toBe(1);

    const suspend = await request(app)
      .patch(`/api/v1/platform/tenants/${tenant.id}`)
      .set(auth(platformToken))
      .send({ status: 'suspended' });
    expect(suspend.status).toBe(200);
    expect(dataOf<{ tenant: { status: string }; sessionsRevoked: number }>(suspend)).toMatchObject({
      tenant: { status: 'suspended' },
      sessionsRevoked: 1,
    });
    expect(await sessions()).toBe(0);
    expect(errorCode(await request(app).get('/api/v1/users/me').set(auth(adminToken)))).toBe(
      'TENANT_SUSPENDED',
    );

    const audit = await withoutTenantScope('test', () =>
      AuditLog.findOne({ action: 'tenant.suspend', tenantId: tenant._id }),
    );
    expect(audit?.meta).toMatchObject({ previousStatus: 'active', sessionsRevoked: 1 });

    const activate = await request(app)
      .patch(`/api/v1/platform/tenants/${tenant.id}`)
      .set(auth(platformToken))
      .send({ status: 'active' });
    expect(activate.status).toBe(200);
    const relogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'kavya@bright.example', password: 'Admin-password-1' });
    expect(relogin.status).toBe(200);
  });

  it('platform audit entries are invisible inside a tenant context', async () => {
    const tenant = await Tenant.findOne({ slug: 'bright-coaching' }).orFail();
    const visible = await runWithTenant({ tenantId: tenant.id, userId: null, role: 'system' }, () =>
      AuditLog.find(),
    );
    expect(visible.every((e) => e.tenantId?.equals(tenant._id))).toBe(true);
    expect(visible.map((e) => e.action)).not.toContain('platform.login');
  });

  it('restores a business deleted less than 30 days ago, and only by activating it', async () => {
    const tenant = await Tenant.findOne({ slug: 'bright-coaching' }).orFail();
    const patch = (status: string) =>
      request(app)
        .patch(`/api/v1/platform/tenants/${tenant.id}`)
        .set(auth(platformToken))
        .send({ status });
    await Tenant.updateOne(
      { _id: tenant._id },
      { status: 'deleted', deletedAt: new Date(Date.now() - 29 * 86_400_000) },
    );
    expect((await patch('suspended')).status).toBe(404);

    const restore = await patch('active');
    expect(restore.status).toBe(200);
    const restored = await Tenant.findById(tenant._id).orFail();
    expect(restored.status).toBe('active');
    expect(restored.deletedAt).toBeNull();
    const audit = await withoutTenantScope('test', () =>
      AuditLog.findOne({ action: 'tenant.activate', tenantId: tenant._id }).sort({ _id: -1 }),
    );
    expect(audit?.meta).toMatchObject({ previousStatus: 'deleted' });

    await Tenant.updateOne(
      { _id: tenant._id },
      { status: 'deleted', deletedAt: new Date(Date.now() - 31 * 86_400_000) },
    );
    expect((await patch('active')).status).toBe(404);
    await Tenant.updateOne({ _id: tenant._id }, { status: 'active', deletedAt: null });
  });

  it('404 for an unknown tenant, 400 for a bad status', async () => {
    const unknown = await request(app)
      .patch('/api/v1/platform/tenants/0123456789abcdef01234567')
      .set(auth(platformToken))
      .send({ status: 'suspended' });
    expect(unknown.status).toBe(404);
    const tenant = await Tenant.findOne().orFail();
    const bad = await request(app)
      .patch(`/api/v1/platform/tenants/${tenant.id}`)
      .set(auth(platformToken))
      .send({ status: 'deleted' });
    expect(bad.status).toBe(400);
  });
});

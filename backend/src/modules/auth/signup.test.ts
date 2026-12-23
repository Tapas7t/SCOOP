// PRD AUTH-10: self-serve business signup, email verification, the platform owner's approval
// queue and the signupMode setting.
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withoutTenantScope } from '../../db/tenantContext.js';
import { dataOf, errorOf, makeMember, makeTenant, type TestUser } from '../../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp, TEST_AUTH_CONFIG, tokenFromMail } from '../../test/testApp.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { PlatformAdmin } from '../platform/platformAdmin.model.js';
import { setSignupMode } from '../platform/platformSettings.model.js';
import { Tenant } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import { signPlatformAccessToken } from './tokens.js';

const { app, mails } = createTestApp();
const PASSWORD = 'Owner-pass-123';

let platformHeaders: { Authorization: string };
let tenantAdmin: TestUser;
let counter = 0;

/** A signup body with a fresh email and phone. */
function signupBody(overrides: Record<string, unknown> = {}) {
  counter += 1;
  return {
    businessName: `Signup Business ${String(counter)}`,
    industry: 'education',
    name: 'Priya Owner',
    email: `owner${String(counter)}@signup.example`,
    phone: `98100${String(10_000 + counter)}`,
    password: PASSWORD,
    ...overrides,
  };
}

const auditExists = (filter: Record<string, unknown>) =>
  withoutTenantScope('test: read audit', () => AuditLog.exists(filter));
const signup = (body: object) => request(app).post('/api/v1/auth/signup').send(body);
const login = (identifier: string, password = PASSWORD) =>
  request(app).post('/api/v1/auth/login').send({ identifier, password });
const verify = (token: string) => request(app).post('/api/v1/auth/verify-email').send({ token });

const tenantOfEmail = async (email: string) => {
  const owner = await withoutTenantScope('test: find owner', () => User.findOne({ email }));
  return owner ? Tenant.findById(owner.tenantId) : null;
};

/** Signs up and opens the verification link; returns the tenant. */
async function signedUpAndVerified(overrides: Record<string, unknown> = {}) {
  const body = signupBody(overrides);
  expect((await signup(body)).status).toBe(202);
  expect((await verify(tokenFromMail(mails.at(-1)))).status).toBe(200);
  const tenant = await tenantOfEmail(body.email);
  if (!tenant) throw new Error('no tenant');
  return { body, tenant };
}

beforeAll(async () => {
  await startMemoryMongo();
  const admin = await PlatformAdmin.create({
    name: 'Owner',
    email: 'platform@scoop.example',
    passwordHash: 'x',
  });
  const token = signPlatformAccessToken(
    { adminId: admin.id, tokenVersion: 0 },
    TEST_AUTH_CONFIG.platformTokenSecret,
    900,
  );
  platformHeaders = { Authorization: `Bearer ${token}` };
  tenantAdmin = await makeMember(
    await makeTenant('Existing Biz'),
    'admin@existing.example',
    'admin',
  );
}, 180_000);

afterAll(async () => {
  await stopMemoryMongo();
});

beforeEach(async () => {
  mails.length = 0;
  await setSignupMode('approval');
});

describe('GET /auth/signup-options', () => {
  it('lists the industries and whether signups are open', async () => {
    const res = await request(app).get('/api/v1/auth/signup-options');
    expect(res.status).toBe(200);
    const data = dataOf<{
      open: boolean;
      needsApproval: boolean;
      industries: { value: string; dealValueLabel: string }[];
    }>(res);
    expect(data).toMatchObject({ open: true, needsApproval: true });
    expect(data.industries.map((i) => i.value)).toEqual([
      'real_estate',
      'education',
      'insurance',
      'finance',
      'other',
    ]);
    expect(data.industries.find((i) => i.value === 'finance')?.dealValueLabel).toBe('Loan amount');
  });
});

describe('POST /auth/signup', () => {
  it('creates a pending business with industry presets and an unverified owner admin', async () => {
    const body = signupBody({ phone: '98100 55555' });
    const res = await signup(body);
    expect(res.status).toBe(202);
    expect(JSON.stringify(res.body)).not.toContain(body.email);

    const owner = await withoutTenantScope('test', () => User.findOne({ email: body.email }));
    expect(owner).toMatchObject({
      role: 'admin',
      status: 'active',
      emailVerified: false,
      phone: '+919810055555',
    });
    const tenant = await Tenant.findById(owner?.tenantId).orFail();
    expect(tenant.status).toBe('pending');
    expect(tenant.industry).toBe('education');
    expect(tenant.settings?.dealValue).toMatchObject({ enabled: true, label: 'Course fee' });
    expect(tenant.settings?.leadSources).toContain('Shiksha');
    expect(tenant.settings?.lostReasons).toContain('Fees too high');
    expect(tenant.signup?.ownerUserId.toString()).toBe(owner?.id);

    const mail = mails.at(-1);
    expect(mail?.to).toBe(body.email);
    expect(mail?.text).toContain('/verify-email#token=');
  });

  it('answers the same for a taken email or phone and emails the address typed instead', async () => {
    const first = signupBody();
    await signup(first);
    const tenantsBefore = await Tenant.countDocuments();
    mails.length = 0;

    const sameEmail = await signup(signupBody({ email: first.email }));
    const samePhone = await signup(
      signupBody({ phone: first.phone, email: 'other@signup.example' }),
    );
    const fresh = await signup(signupBody());
    expect([sameEmail.status, samePhone.status, fresh.status]).toEqual([202, 202, 202]);
    expect(sameEmail.body).toEqual(fresh.body);
    expect(samePhone.body).toEqual(fresh.body);
    expect(await Tenant.countDocuments()).toBe(tenantsBefore + 1);

    expect(mails[0]?.to).toBe(first.email);
    expect(mails[0]?.text).toContain('already have a Scoop account');
    expect(mails[1]?.to).toBe('other@signup.example');
    expect(mails[1]?.text).toContain('phone number is already used');
  });

  it('treats an email already used by a team member like any other taken email', async () => {
    const res = await signup(signupBody({ email: 'admin@existing.example' }));
    expect(res.status).toBe(202);
    expect(mails.at(-1)?.subject).toBe('About your Scoop signup');
  });

  it('silently ignores bots that fill the honeypot field', async () => {
    const body = signupBody({ website: 'https://spam.example' });
    const res = await signup(body);
    expect(res.status).toBe(202);
    expect(await tenantOfEmail(body.email)).toBeNull();
    expect(mails).toHaveLength(0);
  });

  it('validates fields and refuses unknown ones', async () => {
    const res = await signup({
      ...signupBody(),
      industry: 'space',
      phone: '12',
      password: 'short',
    });
    expect(res.status).toBe(400);
    expect(Object.keys(errorOf(res).fields ?? {})).toEqual(
      expect.arrayContaining(['industry', 'password']),
    );
    const badPhone = await signup(signupBody({ phone: '12' }));
    expect(errorOf(badPhone).fields?.phone).toBeDefined();
    const extra = await signup({ ...signupBody(), role: 'admin' });
    expect(extra.status).toBe(400);
  });

  it('is refused while signups are closed', async () => {
    await setSignupMode('closed');
    const res = await signup(signupBody());
    expect(res.status).toBe(403);
    expect(errorOf(res).code).toBe('SIGNUP_CLOSED');
    const options = await request(app).get('/api/v1/auth/signup-options');
    expect(dataOf<{ open: boolean }>(options).open).toBe(false);
  });

  it('is rate limited per IP (5 an hour by default)', async () => {
    const limited = createTestApp({
      rateLimits: { apiPerMinute: 1_000, authPerMinute: 1_000, signupsPerHour: 2 },
    }).app;
    const statuses: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      statuses.push((await request(limited).post('/api/v1/auth/signup').send(signupBody())).status);
    }
    expect(statuses).toEqual([202, 202, 429]);
  });
});

describe('email verification and login while pending', () => {
  it('says what the owner is waiting for, only after the right password', async () => {
    const body = signupBody();
    await signup(body);
    const token = tokenFromMail(mails.at(-1));

    const wrong = await login(body.email, 'wrong-password-1');
    expect(errorOf(wrong).code).toBe('INVALID_CREDENTIALS');
    const unverified = await login(body.email);
    expect(unverified.status).toBe(403);
    expect(errorOf(unverified).code).toBe('EMAIL_NOT_VERIFIED');

    const verified = await verify(token);
    expect(dataOf<{ status: string }>(verified)).toEqual({ status: 'pending' });
    const again = await verify(token);
    expect(again.status).toBe(400);
    expect(errorOf(again).code).toBe('INVALID_REQUEST');

    const pending = await login(body.phone);
    expect(pending.status).toBe(403);
    expect(errorOf(pending).code).toBe('TENANT_PENDING');
  });

  it('activates the business at once when signupMode is open', async () => {
    await setSignupMode('open');
    const { body, tenant } = await signedUpAndVerified();
    expect(tenant.status).toBe('active');
    const res = await login(body.email);
    expect(res.status).toBe(200);
    expect(dataOf<{ user: { role: string } }>(res).user.role).toBe('admin');
  });

  it('resends a link with a generic answer', async () => {
    const body = signupBody();
    await signup(body);
    mails.length = 0;
    const res = await request(app)
      .post('/api/v1/auth/resend-verification')
      .send({ email: body.email });
    const unknown = await request(app)
      .post('/api/v1/auth/resend-verification')
      .send({ email: 'nobody@signup.example' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(unknown.body);
    await expect.poll(() => mails.length).toBe(1);
    expect((await verify(tokenFromMail(mails[0]))).status).toBe(200);
  });
});

describe('platform approval queue', () => {
  const approve = (id: string, headers = platformHeaders) =>
    request(app).post(`/api/v1/platform/tenants/${id}/approve`).set(headers);
  const reject = (id: string, body: object = {}, headers = platformHeaders) =>
    request(app).post(`/api/v1/platform/tenants/${id}/reject`).set(headers).send(body);

  it('lists pending signups with their owner, then approves one and emails the owner', async () => {
    const { body, tenant } = await signedUpAndVerified();
    const list = await request(app)
      .get('/api/v1/platform/tenants?status=pending&limit=100')
      .set(platformHeaders);
    const row = dataOf<
      { id: string; industry: string; signup: { emailVerified: boolean; owner: object } }[]
    >(list).find((t) => t.id === tenant.id);
    expect(row).toMatchObject({
      industry: 'education',
      signup: { emailVerified: true, owner: { name: 'Priya Owner', email: body.email } },
    });

    mails.length = 0;
    const res = await approve(tenant.id);
    expect(res.status).toBe(200);
    expect(dataOf<{ tenant: { status: string }; emailSent: boolean }>(res)).toMatchObject({
      tenant: { status: 'active' },
      emailSent: true,
    });
    expect(mails[0]).toMatchObject({ to: body.email });
    expect(mails[0]?.subject).toContain('is approved');
    expect((await login(body.email)).status).toBe(200);
    expect(await auditExists({ action: 'tenant.approve', tenantId: tenant._id })).toBeTruthy();

    const twice = await approve(tenant.id);
    expect(twice.status).toBe(409);
  });

  it("won't approve before the owner has confirmed their email", async () => {
    const body = signupBody();
    await signup(body);
    const tenant = await tenantOfEmail(body.email);
    const res = await approve(tenant?.id ?? '');
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('CONFLICT');
  });

  it('rejects with a reason the owner gets by email; they then see a rejected answer', async () => {
    const { body, tenant } = await signedUpAndVerified();
    mails.length = 0;
    const res = await reject(tenant.id, { reason: 'We could not verify the business.' });
    expect(res.status).toBe(200);
    expect(mails[0]?.text).toContain('Reason: We could not verify the business.');
    const loggedIn = await login(body.email);
    expect(loggedIn.status).toBe(403);
    expect(errorOf(loggedIn).code).toBe('TENANT_REJECTED');
    const audit = await withoutTenantScope('test: read audit', () =>
      AuditLog.findOne({ action: 'tenant.reject', tenantId: tenant._id }),
    );
    expect(audit?.meta).toMatchObject({ hasReason: true });
    expect(JSON.stringify(audit?.meta)).not.toContain('verify the business');
    // A rejected business can still be approved later; suspending it is not the way.
    const patch = await request(app)
      .patch(`/api/v1/platform/tenants/${tenant.id}`)
      .set(platformHeaders)
      .send({ status: 'active' });
    expect(patch.status).toBe(409);
    expect((await approve(tenant.id)).status).toBe(200);
  });

  it('rejects without a reason too', async () => {
    const { tenant } = await signedUpAndVerified();
    const res = await reject(tenant.id);
    expect(res.status).toBe(200);
    expect(mails.at(-1)?.text).not.toContain('Reason:');
  });

  it('refuses tenant tokens and unknown ids', async () => {
    const { tenant } = await signedUpAndVerified();
    expect((await approve(tenant.id, tenantAdmin.headers)).status).toBe(401);
    expect((await reject(tenant.id, {}, tenantAdmin.headers)).status).toBe(401);
    expect((await approve('0123456789abcdef01234567')).status).toBe(404);
    const settings = await request(app).get('/api/v1/platform/settings').set(tenantAdmin.headers);
    expect(settings.status).toBe(401);
  });
});

describe('platform settings: signupMode', () => {
  it('reads and changes the mode, with an audit entry', async () => {
    const read = await request(app).get('/api/v1/platform/settings').set(platformHeaders);
    expect(dataOf<{ signupMode: string }>(read).signupMode).toBe('approval');
    const res = await request(app)
      .patch('/api/v1/platform/settings')
      .set(platformHeaders)
      .send({ signupMode: 'closed' });
    expect(dataOf<{ signupMode: string }>(res).signupMode).toBe('closed');
    const bad = await request(app)
      .patch('/api/v1/platform/settings')
      .set(platformHeaders)
      .send({ signupMode: 'everyone' });
    expect(bad.status).toBe(400);
    expect(await auditExists({ action: 'platform.settings_update' })).toBeTruthy();
  });
});

describe('POST /platform/tenants with an industry', () => {
  it('pre-fills the presets for a business the owner creates', async () => {
    const res = await request(app).post('/api/v1/platform/tenants').set(platformHeaders).send({
      name: 'Shield Insurance',
      adminEmail: 'admin@shield.example',
      adminName: 'Ravi',
      industry: 'insurance',
    });
    expect(res.status).toBe(201);
    const tenant = await Tenant.findById(dataOf<{ tenant: { id: string } }>(res).tenant.id);
    expect(tenant?.settings?.dealValue?.label).toBe('Premium');
    expect(tenant?.settings?.leadSources).toContain('PolicyBazaar');
  });
});

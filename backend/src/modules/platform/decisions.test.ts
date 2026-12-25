// The approval workflow (PRD AUTH-10): one decision per signup even under a race, a complete
// audit history, and recovery for owners rejected before they confirmed their email.
// The mailer is a fake: nothing is ever sent.
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withoutTenantScope } from '../../db/tenantContext.js';
import type { MailMessage } from '../../services/mailer.js';
import { dataOf, errorOf, makeMember, makeTenant, type TestUser } from '../../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp, TEST_AUTH_CONFIG, tokenFromMail } from '../../test/testApp.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { EmailVerification } from '../auth/emailVerification.model.js';
import { signPlatformAccessToken } from '../auth/tokens.js';
import { Tenant } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import { PlatformAdmin } from './platformAdmin.model.js';
import { setSignupMode } from './platformSettings.model.js';

const PASSWORD = 'Owner-pass-123';
const mails: MailMessage[] = [];
let mailDown = false;
const mailer = {
  send(message: MailMessage) {
    if (mailDown) return Promise.reject(new Error('mail down'));
    mails.push(message);
    return Promise.resolve();
  },
};
const { app } = createTestApp({ mailer });

let headers: { Authorization: string };
let tenantAdmin: TestUser;
let counter = 0;

const verify = (token: string) => request(app).post('/api/v1/auth/verify-email').send({ token });
const login = (identifier: string, password = PASSWORD) =>
  request(app).post('/api/v1/auth/login').send({ identifier, password });
const askForLink = (email: string) =>
  request(app).post('/api/v1/auth/resend-verification').send({ email });
const approve = (id: string, body?: object) =>
  request(app).post(`/api/v1/platform/tenants/${id}/approve`).set(headers).send(body);
const reject = (id: string, body: object = {}) =>
  request(app).post(`/api/v1/platform/tenants/${id}/reject`).set(headers).send(body);
const messageOf = (res: { body: unknown }) =>
  (res.body as { error: { message: string } }).error.message;
const statusOf = async (id: string) => (await Tenant.findById(id).orFail()).status;
const actions = async (id: string) =>
  (
    await withoutTenantScope('test: audit', () =>
      AuditLog.find({ tenantId: id }).sort({ createdAt: 1, _id: 1 }),
    )
  ).map((entry) => entry.action);
const links = (id: string) =>
  withoutTenantScope('test: links', () => EmailVerification.find({ tenantId: id }));

async function signUp({ confirmed }: { confirmed: boolean }) {
  counter += 1;
  const email = `decide${String(counter)}@signup.example`;
  const res = await request(app)
    .post('/api/v1/auth/signup')
    .send({
      businessName: `Decide ${String(counter)}`,
      industry: 'education',
      name: 'Priya Owner',
      email,
      phone: `98200${String(10_000 + counter)}`,
      password: PASSWORD,
    });
  expect(res.status).toBe(202);
  const token = tokenFromMail(mails.at(-1));
  if (confirmed) expect((await verify(token)).status).toBe(200);
  const owner = await withoutTenantScope('test: owner', () => User.findOne({ email }).orFail());
  mails.length = 0;
  return { id: owner.tenantId.toString(), email, token };
}

/** Rejected before confirming, then sent a new link. */
async function rejectedWithNewLink(reason?: string) {
  const signup = await signUp({ confirmed: false });
  expect((await reject(signup.id, reason ? { reason } : {})).status).toBe(200);
  mails.length = 0;
  await askForLink(signup.email);
  await expect.poll(() => mails.length).toBe(1);
  return { ...signup, oldToken: signup.token, token: tokenFromMail(mails[0]) };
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
  headers = { Authorization: `Bearer ${token}` };
  tenantAdmin = await makeMember(await makeTenant('Other Biz'), 'admin@other.example', 'admin');
}, 180_000);

afterAll(stopMemoryMongo);
beforeEach(async () => {
  mails.length = 0;
  mailDown = false;
  await setSignupMode('approval');
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('one decision per signup', () => {
  it('lets exactly one of a concurrent approve and reject succeed', async () => {
    for (let round = 0; round < 8; round += 1) {
      const { id } = await signUp({ confirmed: true });
      const [approved, rejected] = await Promise.all([
        approve(id, { expectedStatus: 'pending' }),
        reject(id),
      ]);
      expect([approved.status, rejected.status].sort()).toEqual([200, 409]);
      const won = approved.status === 200 ? 'active' : 'rejected';
      expect(await statusOf(id)).toBe(won);
      expect(mails).toHaveLength(1); // the owner never gets both answers
      expect(mails[0]?.subject.includes('is approved')).toBe(won === 'active');
      expect(await actions(id)).toEqual([
        won === 'active' ? 'tenant.approve' : 'tenant.reject',
        'tenant.decision_delivery',
      ]);
    }
  });

  it.each([
    ['approvals', (id: string) => approve(id), 'tenant.approve'],
    ['rejections', (id: string) => reject(id), 'tenant.reject'],
  ] as const)('lets one of five concurrent %s succeed', async (_name, act, action) => {
    const { id } = await signUp({ confirmed: true });
    const results = await Promise.all(Array.from({ length: 5 }, () => act(id)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    expect(mails).toHaveLength(1);
    expect((await actions(id)).filter((a) => a === action)).toHaveLength(1);
  });

  it('refuses an approval made from an out-of-date screen, but allows a deliberate one', async () => {
    const { id } = await signUp({ confirmed: true });
    await reject(id);
    const stale = await approve(id, { expectedStatus: 'pending' });
    expect(stale.status).toBe(409);
    expect(messageOf(stale)).toBe('This business has already been rejected.');
    expect(await statusOf(id)).toBe('rejected');

    expect((await approve(id, { expectedStatus: 'rejected' })).status).toBe(200);
    const late = await reject(id);
    expect(late.status).toBe(409);
    expect(messageOf(late)).toBe('This business has already been approved.');
    expect(await statusOf(id)).toBe('active');
  });

  it('refuses to decide a business that never signed up, or an unknown status', async () => {
    const made = await makeTenant('Made Here');
    expect((await approve(made.id)).status).toBe(409);
    expect((await reject(made.id)).status).toBe(409);
    expect((await approve(made.id, { expectedStatus: 'active' })).status).toBe(400);
    expect((await reject('0123456789abcdef01234567')).status).toBe(404);
  });

  it('is only for platform owners', async () => {
    const { id } = await signUp({ confirmed: true });
    for (const action of ['approve', 'reject']) {
      const path = `/api/v1/platform/tenants/${id}/${action}`;
      expect((await request(app).post(path)).status).toBe(401);
      expect((await request(app).post(path).set(tenantAdmin.headers)).status).toBe(401);
    }
    expect(await statusOf(id)).toBe('pending');
  });
});

describe('audit history', () => {
  it.each([
    ['approve', approve],
    ['reject', reject],
  ] as const)('changes nothing when the %s cannot be audited', async (_name, act) => {
    const { id } = await signUp({ confirmed: true });
    vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('audit down'));
    expect((await act(id)).status).toBe(500);
    expect(await statusOf(id)).toBe('pending');
    expect(mails).toHaveLength(0);
    expect(await actions(id)).toEqual([]);
    expect((await act(id)).status).toBe(200);
  });

  it('keeps the decision and records it when the email fails', async () => {
    const { id } = await signUp({ confirmed: true });
    mailDown = true;
    const res = await approve(id);
    expect(res.status).toBe(200);
    expect(dataOf<{ emailSent: boolean }>(res).emailSent).toBe(false);
    expect(await statusOf(id)).toBe('active');
    const delivery = await withoutTenantScope('test: audit', () =>
      AuditLog.findOne({ tenantId: id, action: 'tenant.decision_delivery' }),
    );
    expect(delivery?.meta).toEqual({ decision: 'approved', emailSent: false });
  });
});

describe('owner lookup failing after the decision is saved', () => {
  it.each([
    ['approve', approve, 'active', 'approved'],
    ['reject', reject, 'rejected', 'rejected'],
  ] as const)('still reports the %s, without an email', async (name, act, status, decision) => {
    const { id } = await signUp({ confirmed: true });
    const lookup = vi.spyOn(User, 'findById').mockImplementationOnce((() => ({
      select: () => Promise.reject(new Error('database blip')),
    })) as never);
    const res = await act(id);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(200);
    expect(dataOf<{ emailSent: boolean }>(res).emailSent).toBe(false);
    expect(mails).toHaveLength(0);
    expect(await statusOf(id)).toBe(status);
    // One decision, not retried, and its failed delivery.
    expect(await actions(id)).toEqual([`tenant.${name}`, 'tenant.decision_delivery']);
    const delivery = await withoutTenantScope('test: audit', () =>
      AuditLog.findOne({ tenantId: id, action: 'tenant.decision_delivery' }),
    );
    expect(delivery?.meta).toEqual({ decision, emailSent: false });
  });
});

describe('recovery after a rejection without a confirmed email', () => {
  it('returns to the queue once confirmed, keeps the history and can then be approved', async () => {
    const { id, email, token, oldToken } = await rejectedWithNewLink('Please confirm your email');
    expect((await verify(oldToken)).status).toBe(400);

    const confirmed = await verify(token);
    expect(dataOf<{ status: string }>(confirmed).status).toBe('pending');
    expect((await verify(token)).status).toBe(400); // single use
    expect(errorOf(await login(email)).code).toBe('TENANT_PENDING');
    const tenant = await Tenant.findById(id).orFail();
    expect(tenant.signup).toMatchObject({ rejectionReason: 'Please confirm your email' });
    expect(tenant.signup?.decidedAt).toBeInstanceOf(Date);

    expect((await approve(id, { expectedStatus: 'pending' })).status).toBe(200);
    expect((await login(email)).status).toBe(200);
    expect(await actions(id)).toEqual([
      'tenant.reject',
      'tenant.decision_delivery',
      'tenant.signup_reopened',
      'tenant.approve',
      'tenant.decision_delivery',
    ]);
  });

  it('tells the owner how, in the email and only after the right password', async () => {
    const { id, email } = await signUp({ confirmed: false });
    await reject(id);
    expect(mails[0]?.text).toContain('Your email was never confirmed');
    expect(errorOf(await login(email, 'wrong-password-1')).code).toBe('INVALID_CREDENTIALS');
    const refused = await login(email);
    expect(refused.status).toBe(403);
    expect(errorOf(refused).code).toBe('EMAIL_NOT_VERIFIED');
    expect(messageOf(refused)).toContain("wasn't approved");
  });

  it('never opens by itself, even when sign-ups are open', async () => {
    const { id, token } = await rejectedWithNewLink();
    await setSignupMode('open');
    expect(dataOf<{ status: string }>(await verify(token)).status).toBe('pending');
    expect(await statusOf(id)).toBe('pending');
  });

  it('works once: a second rejection, after confirming, stands', async () => {
    const { id, email, token } = await rejectedWithNewLink();
    await verify(token);
    mails.length = 0;
    expect((await reject(id)).status).toBe(200);
    expect(mails[0]?.text).not.toContain('never confirmed');
    expect(errorOf(await login(email)).code).toBe('TENANT_REJECTED');
    mails.length = 0;
    expect((await askForLink(email)).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(mails).toHaveLength(0);
    expect(await links(id)).toHaveLength(0);
  });

  it('expires after 24 hours, and a new link can be asked for', async () => {
    const { id, email, token } = await rejectedWithNewLink();
    const [link] = await links(id);
    const hours = ((link?.expiresAt.getTime() ?? 0) - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(23.9);
    expect(hours).toBeLessThanOrEqual(24);
    await withoutTenantScope('test: age the link', () =>
      EmailVerification.collection.updateOne(
        { _id: link?._id },
        { $set: { expiresAt: new Date(Date.now() - 1000), createdAt: new Date(0) } },
      ),
    );
    expect((await verify(token)).status).toBe(400);
    expect(await statusOf(id)).toBe('rejected');
    mails.length = 0;
    await askForLink(email);
    await expect.poll(() => mails.length).toBe(1);
    expect((await verify(tokenFromMail(mails[0]))).status).toBe(200);
  });

  it('sends one link for several requests at once, with the same answer as an unknown email', async () => {
    const { id, email } = await signUp({ confirmed: false });
    await reject(id);
    mails.length = 0;
    const [unknown, ...answers] = await Promise.all([
      askForLink('nobody@signup.example'),
      askForLink(email),
      askForLink(email),
      askForLink(email),
    ]);
    for (const answer of answers) expect(answer.body).toEqual(unknown.body);
    await expect.poll(() => mails.length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(mails).toHaveLength(1);
    expect(await links(id)).toHaveLength(1);
  });

  it('never leaves a half-made state when confirming races a rejection', async () => {
    for (let round = 0; round < 6; round += 1) {
      const { id, token } = await signUp({ confirmed: false });
      const [confirmed, rejected] = await Promise.all([verify(token), reject(id)]);
      expect(rejected.status).toBe(200);
      const tenant = await Tenant.findById(id).orFail();
      const owner = await withoutTenantScope('test: owner', () =>
        User.findOne({ tenantId: id }).orFail(),
      );
      expect(tenant.status).toBe('rejected');
      expect(owner.emailVerified).toBe(confirmed.status === 200);
      expect(Boolean(tenant.signup?.emailVerifiedAt)).toBe(owner.emailVerified);
    }
  });

  it("does nothing for other people's or suspended businesses", async () => {
    const { id, email, token } = await signUp({ confirmed: false });
    await Tenant.updateOne({ _id: id }, { $set: { status: 'suspended' } });
    expect((await verify(token)).status).toBe(400);
    await askForLink(email);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(mails).toHaveLength(0);
    expect(await statusOf(id)).toBe('suspended');
  });
});

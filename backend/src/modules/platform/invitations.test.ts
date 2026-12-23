// Platform owner provisioning: who the admins are, what happened to their invitation, sending
// it again, and creating a business safely. The mailer is a fake: nothing is ever sent.
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withoutTenantScope } from '../../db/tenantContext.js';
import { MailDeliveryError, type MailMessage } from '../../services/mailer.js';
import {
  dataOf,
  errorOf,
  inTenant,
  makeMember,
  makeTenant,
  type TestUser,
} from '../../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp, TEST_AUTH_CONFIG, tokenFromMail } from '../../test/testApp.js';
import { AuditLog } from '../audit/auditLog.model.js';
import type { InvitationView } from '../auth/invitation.js';
import { Invite } from '../auth/invite.model.js';
import { hashToken, signPlatformAccessToken } from '../auth/tokens.js';
import { Tenant, type TenantDocument } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import { createPlatformAdmin, RESEND_COOLDOWN_MS } from './platform.service.js';

const PASSWORD = 'First-admin-pass-1';
const HOUR = 3_600_000;

const mails: MailMessage[] = [];
/** Set to make the email service refuse everything, with this error code. */
let mailFailure: string | null = null;
const mailer = {
  send(message: MailMessage) {
    if (mailFailure !== null) {
      return Promise.reject(
        new MailDeliveryError(
          {
            code: mailFailure,
            responseCode: 403,
            timeoutType: null,
            retryable: false,
            providerMessage: 'provider-text-that-must-not-leak',
          },
          1,
        ),
      );
    }
    mails.push(message);
    return Promise.resolve();
  },
};
const { app } = createTestApp({ mailer });

let owner: { Authorization: string };
let ownerId: string;

interface AdminRow {
  id: string;
  name: string;
  email: string | null;
  status: string;
  invitation: InvitationView | null;
}
interface Row {
  id: string;
  name: string;
  slug: string;
  admins: AdminRow[];
}
interface Created {
  tenant: { id: string; name: string; slug: string };
  admin: AdminRow & { role: string };
  inviteEmailSent: boolean;
  auditRecorded: boolean;
}

const unscoped = <T>(fn: () => T) => withoutTenantScope('test', fn);
const create = (body: { name: string; adminEmail: string }) =>
  request(app)
    .post('/api/v1/platform/tenants')
    .set(owner)
    .send({ adminName: 'Asha Mehta', ...body });
const resend = (tenantId: string, userId: string, headers = owner, target = app) =>
  request(target)
    .post(`/api/v1/platform/tenants/${tenantId}/admins/${userId}/resend-invite`)
    .set(headers);
const accept = (token: string) =>
  request(app).post('/api/v1/auth/accept-invite').send({ token, name: 'Asha', password: PASSWORD });

async function created(name: string, adminEmail: string): Promise<Created> {
  const res = await create({ name, adminEmail });
  expect(res.status).toBe(201);
  return dataOf<Created>(res);
}
async function row(tenantId: string): Promise<Row> {
  const res = await request(app).get(`/api/v1/platform/tenants/${tenantId}`).set(owner);
  expect(res.status).toBe(200);
  return dataOf<Row>(res);
}
async function firstAdmin(tenantId: string): Promise<AdminRow> {
  const admin = (await row(tenantId)).admins[0];
  if (!admin) throw new Error('No admin');
  return admin;
}
/** Moves the last attempt into the past, so the wait between two sends is over. */
const waitOut = (userId: string) =>
  unscoped(() =>
    User.updateOne(
      { _id: userId },
      { $set: { 'invitation.attemptAt': new Date(Date.now() - RESEND_COOLDOWN_MS - 1_000) } },
    ),
  );
const liveInvites = (userId: string) =>
  unscoped(() => Invite.countDocuments({ userId, expiresAt: { $gt: new Date() } }));
const auditActions = async (tenantId: string) =>
  (await unscoped(() => AuditLog.find({ tenantId }).sort({ createdAt: 1, _id: 1 }))).map(
    (e) => e.action,
  );

beforeAll(async () => {
  await startMemoryMongo();
  const { admin } = await createPlatformAdmin({
    email: 'owner@scoop.example',
    name: 'Owner',
    password: 'Platform-password-123',
    encryptionKey: TEST_AUTH_CONFIG.encryptionKey,
  });
  ownerId = admin.id;
  owner = {
    Authorization: `Bearer ${signPlatformAccessToken({ adminId: ownerId, tokenVersion: 0 }, TEST_AUTH_CONFIG.platformTokenSecret, 900)}`,
  };
}, 180_000);

afterAll(async () => {
  await stopMemoryMongo();
});

beforeEach(() => {
  mails.length = 0;
  mailFailure = null;
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('admins of each business', () => {
  it('shows the admin of a directly created business, in the list and on its own', async () => {
    const { tenant } = await created('Direct Co', 'asha@direct.example');
    const res = await request(app).get('/api/v1/platform/tenants?limit=100').set(owner);
    const listed = dataOf<Row[]>(res).find((t) => t.id === tenant.id);
    expect(listed?.admins).toMatchObject([
      {
        name: 'Asha Mehta',
        email: 'asha@direct.example',
        status: 'invited',
        invitation: { status: 'pending' },
      },
    ]);
    expect(await row(tenant.id)).toEqual(listed);
  });

  it('shows the admin of a business that signed up; they were never invited', async () => {
    await request(app).post('/api/v1/auth/signup').send({
      businessName: 'Signed Up Co',
      industry: 'education',
      name: 'Priya Sharma',
      email: 'priya@signedup.example',
      phone: '98100 66001',
      password: PASSWORD,
    });
    const tenant = await Tenant.findOne({ name: 'Signed Up Co' }).orFail();
    expect((await row(tenant.id)).admins).toEqual([
      {
        id: tenant.signup?.ownerUserId.toString(),
        name: 'Priya Sharma',
        email: 'priya@signedup.example',
        status: 'active',
        invitation: null,
      },
    ]);
  });

  it('reads the current admins, not whoever signed up', async () => {
    const tenant = await makeTenant('Handed Over Co');
    const founder = await makeMember(tenant, 'founder@handed.example', 'agent');
    const current = await makeMember(tenant, 'current@handed.example', 'admin');
    tenant.set('signup', { ownerUserId: founder.user._id });
    await tenant.save();
    expect((await row(tenant.id)).admins.map((a) => a.id)).toEqual([current.id]);
  });

  it('copes with no admin, and lists several oldest first with deactivated ones last', async () => {
    const none = await makeTenant('No Admin Co');
    await makeMember(none, 'agent@none.example', 'agent');
    expect((await row(none.id)).admins).toEqual([]);

    const many = await makeTenant('Many Admins Co');
    await makeMember(many, 'gone@many.example', 'admin', 'deactivated');
    await makeMember(many, 'one@many.example', 'admin');
    await makeMember(many, 'two@many.example', 'admin', 'invited');
    await makeMember(many, 'agent@many.example', 'agent');
    expect((await row(many.id)).admins.map((a) => [a.email, a.status])).toEqual([
      ['one@many.example', 'active'],
      ['two@many.example', 'invited'],
      ['gone@many.example', 'deactivated'],
    ]);
  });

  it('never mixes businesses, and never returns private fields', async () => {
    const a = await created('Mix A', 'a@mix.example');
    const b = await created('Mix B', 'b@mix.example');
    const res = await request(app).get('/api/v1/platform/tenants?limit=100').set(owner);
    const rows = dataOf<Row[]>(res);
    const emails = (id: string) => rows.find((t) => t.id === id)?.admins.map((x) => x.email);
    expect(emails(a.tenant.id)).toEqual(['a@mix.example']);
    expect(emails(b.tenant.id)).toEqual(['b@mix.example']);

    for (const admin of rows.flatMap((t) => t.admins)) {
      expect(Object.keys(admin).sort()).toEqual(['email', 'id', 'invitation', 'name', 'status']);
      if (admin.invitation) {
        expect(Object.keys(admin.invitation).sort()).toEqual([
          'acceptedAt',
          'createdAt',
          'expiresAt',
          'failureReason',
          'sentAt',
          'status',
        ]);
      }
    }
    const token = tokenFromMail(mails[0]);
    for (const secret of [token, hashToken(token), 'passwordHash', 'attemptId']) {
      expect(res.text).not.toContain(secret);
    }
  });

  it('a user never sees invitation bookkeeping in their own profile', async () => {
    const { tenant } = await created('Profile Co', 'p@profile.example');
    await accept(tokenFromMail(mails[0]));
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'p@profile.example', password: PASSWORD });
    const me = await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${dataOf<{ accessToken: string }>(login).accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ data: { email: 'p@profile.example' } });
    expect(me.text).not.toContain('invitation');
    expect((await firstAdmin(tenant.id)).status).toBe('active');
  });
});

describe('invitation status', () => {
  it('pending after the email service takes it, accepted once used, and the link works once', async () => {
    const before = Date.now();
    const { tenant, admin } = await created('Lifecycle Co', 'asha@lifecycle.example');
    expect(admin.invitation).toMatchObject({ status: 'pending', failureReason: null });
    const pending = (await firstAdmin(tenant.id)).invitation;
    expect(pending).toMatchObject({ status: 'pending', acceptedAt: null });
    expect(new Date(pending?.sentAt ?? 0).getTime()).toBeGreaterThanOrEqual(before);
    const life =
      new Date(pending?.expiresAt ?? 0).getTime() - new Date(pending?.createdAt ?? 0).getTime();
    expect(life).toBe(72 * HOUR);

    const token = tokenFromMail(mails[0]);
    expect((await accept(token)).status).toBe(200);
    const after = await firstAdmin(tenant.id);
    expect(after.status).toBe('active');
    expect(after.invitation?.status).toBe('accepted');
    expect(after.invitation?.acceptedAt).not.toBeNull();

    const again = await accept(token);
    expect(again.status).toBe(400);
    expect(errorOf(again).code).toBe('INVALID_REQUEST');
  });

  it.each([
    ['EAUTH', 'service_refused'],
    ['ERATELIMIT', 'service_busy'],
    ['EREJECTED', 'message_refused'],
    ['ETIMEDOUT', 'timeout'],
    ['ECONNECTION', 'unreachable'],
    ['SOMETHING_NEW', 'unknown'],
  ])('failed when sending fails with %s, keeping only a fixed reason', async (code, reason) => {
    mailFailure = code;
    const slug = code.toLowerCase().replace(/_/g, '-');
    const res = await create({ name: `Fail ${code}`, adminEmail: `a@${slug}.example` });
    expect(res.status).toBe(201);
    expect(res.text).not.toContain('provider-text-that-must-not-leak');
    const { tenant } = dataOf<Created>(res);
    expect((await firstAdmin(tenant.id)).invitation).toMatchObject({
      status: 'failed',
      sentAt: null,
      failureReason: reason,
    });
    const stored = await unscoped(() => AuditLog.find({ tenantId: tenant.id }).lean());
    expect(JSON.stringify(stored)).not.toMatch(/provider-text|@/);
  });

  it('expired once the link runs out, even after the invite itself is gone', async () => {
    const { tenant, admin } = await created('Expired Co', 'asha@expired.example');
    const token = tokenFromMail(mails[0]);
    const past = new Date(Date.now() - 1_000);
    await unscoped(() =>
      User.updateOne({ _id: admin.id }, { $set: { 'invitation.expiresAt': past } }),
    );
    await unscoped(() => Invite.updateOne({ userId: admin.id }, { $set: { expiresAt: past } }));
    expect((await accept(token)).status).toBe(400);
    await unscoped(() => Invite.deleteMany({ userId: admin.id })); // what the TTL index does
    expect(await firstAdmin(tenant.id)).toMatchObject({
      status: 'invited',
      invitation: { status: 'expired' },
    });
  });

  it('not sent while no send is confirmed; cancelled when deactivated before joining', async () => {
    const { tenant, admin } = await created('Unsure Co', 'asha@unsure.example');
    await unscoped(() =>
      User.updateOne({ _id: admin.id }, { $set: { 'invitation.sentAt': null } }),
    );
    expect((await firstAdmin(tenant.id)).invitation?.status).toBe('not_sent');
    await unscoped(() => User.updateOne({ _id: admin.id }, { $set: { status: 'deactivated' } }));
    expect((await firstAdmin(tenant.id)).invitation?.status).toBe('cancelled');
  });

  it('the late result of a replaced attempt does not overwrite the newer one', async () => {
    let fail: (e: Error) => void = () => undefined;
    const slow = new Promise<void>((_resolve, reject) => {
      fail = reject;
    });
    const spy = vi.spyOn(mailer, 'send').mockImplementationOnce(() => slow);
    const first = create({ name: 'Slow Co', adminEmail: 'asha@slow.example' }).then((r) => r);
    await vi.waitFor(() => {
      expect(spy).toHaveBeenCalledOnce();
    });
    const tenant = await Tenant.findOne({ name: 'Slow Co' }).orFail();
    const { id } = await firstAdmin(tenant.id);
    await waitOut(id);
    expect((await resend(tenant.id, id)).status).toBe(200);
    fail(new Error('too late'));
    expect(dataOf<Created>(await first).inviteEmailSent).toBe(false);
    expect((await firstAdmin(tenant.id)).invitation?.status).toBe('pending');
  });

  describe('invitations made before they were tracked (read from the audit log)', () => {
    async function legacy(name: string, emailSent: boolean, ageHours: number, status = 'invited') {
      const tenant = await makeTenant(name);
      const email = `asha@${name.toLowerCase().replace(/ /g, '-')}.example`;
      const admin = await makeMember(tenant, email, 'admin', status as 'invited');
      const createdAt = new Date(Date.now() - ageHours * HOUR);
      await unscoped(() =>
        AuditLog.create({
          tenantId: tenant._id,
          actorType: 'platform',
          actorId: ownerId,
          action: 'tenant.create',
          meta: { adminUserId: admin.id, inviteEmailSent: emailSent },
          createdAt,
        }),
      );
      return { tenant, admin };
    }

    it.each([
      ['failed', false, 1, 'invited'],
      ['pending', true, 1, 'invited'],
      ['expired', true, 80, 'invited'],
      ['accepted', true, 1, 'active'],
    ] as const)('%s', async (expected, sent, age, status) => {
      const { tenant } = await legacy(`Legacy ${expected}`, sent, age, status);
      expect((await firstAdmin(tenant.id)).invitation?.status).toBe(expected);
    });

    it('a failed one can be sent again at once, and then works', async () => {
      const { tenant, admin } = await legacy('Legacy Recovered', false, 1);
      const res = await resend(tenant.id, admin.id);
      expect(res.status).toBe(200);
      expect(dataOf<Created>(res).inviteEmailSent).toBe(true);
      expect((await firstAdmin(tenant.id)).invitation?.status).toBe('pending');
      expect((await accept(tokenFromMail(mails[0]))).status).toBe(200);
      expect((await firstAdmin(tenant.id)).invitation?.status).toBe('accepted');
    });
  });
});

describe('POST /platform/tenants/:id/admins/:userId/resend-invite', () => {
  it('replaces the link: the old one stops working, the new one works once', async () => {
    const { tenant, admin } = await created('Resend Co', 'asha@resend.example');
    const oldToken = tokenFromMail(mails[0]);
    await waitOut(admin.id);
    const res = await resend(tenant.id, admin.id);
    expect(res.status).toBe(200);
    expect(dataOf<Created>(res)).toMatchObject({
      inviteEmailSent: true,
      auditRecorded: true,
      admin: { id: admin.id, status: 'invited', invitation: { status: 'pending' } },
    });
    const newToken = tokenFromMail(mails[1]);
    expect(newToken).not.toBe(oldToken);
    expect(res.text).not.toContain(newToken);
    expect(res.text).not.toContain(hashToken(newToken));

    const invites = await unscoped(() => Invite.find({ userId: admin.id }).select('+tokenHash'));
    expect(invites.map((i) => i.tokenHash)).toEqual([hashToken(newToken)]);
    expect((await accept(oldToken)).status).toBe(400);
    expect((await accept(newToken)).status).toBe(200);
    expect((await accept(newToken)).status).toBe(400);
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'asha@resend.example', password: PASSWORD });
    expect(login.status).toBe(200);
  });

  it('recovers a failed invitation, and says so truthfully when it fails again', async () => {
    mailFailure = 'EAUTH';
    const { tenant, admin } = await created('Recover Co', 'asha@recover.example');
    await waitOut(admin.id);
    const failed = await resend(tenant.id, admin.id);
    expect(failed.status).toBe(200);
    expect(dataOf<Created>(failed)).toMatchObject({
      inviteEmailSent: false,
      admin: { invitation: { status: 'failed', failureReason: 'service_refused' } },
    });
    expect(await liveInvites(admin.id)).toBe(1);

    mailFailure = null;
    await waitOut(admin.id);
    expect(dataOf<Created>(await resend(tenant.id, admin.id)).inviteEmailSent).toBe(true);
    expect((await firstAdmin(tenant.id)).invitation).toMatchObject({
      status: 'pending',
      failureReason: null,
    });
  });

  it('audits who did it and how it went, with no email address or token', async () => {
    const { tenant, admin } = await created('Audit Co', 'asha@audit.example');
    await waitOut(admin.id);
    await resend(tenant.id, admin.id);
    expect(await auditActions(tenant.id)).toEqual([
      'tenant.create',
      'tenant.invite_delivery',
      'tenant.invite_resend',
      'tenant.invite_delivery',
    ]);
    const entries = await unscoped(() => AuditLog.find({ tenantId: tenant.id }).lean());
    for (const entry of entries) expect(entry.actorId?.toString()).toBe(ownerId);
    const text = JSON.stringify(entries);
    expect(text).not.toContain('@');
    expect(text).not.toContain(tokenFromMail(mails[1]));
  });

  it('changes and sends nothing when the audit entry cannot be written', async () => {
    const { tenant, admin } = await created('Unaudited Co', 'asha@unaudited.example');
    await waitOut(admin.id);
    vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('audit down'));
    expect((await resend(tenant.id, admin.id)).status).toBe(500);
    expect(mails).toHaveLength(1);
    expect((await accept(tokenFromMail(mails[0]))).status).toBe(200); // the old link still works
  });

  it('refuses anyone but a platform owner', async () => {
    const { tenant, admin } = await created('Guarded Co', 'asha@guarded.example');
    await waitOut(admin.id);
    const doc = await Tenant.findById(tenant.id).orFail();
    const others: (TestUser | null)[] = [
      null,
      await makeMember(doc, 'admin@guarded.example', 'admin'),
      await makeMember(doc, 'agent@guarded.example', 'agent'),
    ];
    for (const other of others) {
      const headers = other?.headers ?? { Authorization: '' };
      expect((await resend(tenant.id, admin.id, headers)).status).toBe(401);
      const read = await request(app).get(`/api/v1/platform/tenants/${tenant.id}`).set(headers);
      expect(read.status).toBe(401);
    }
    expect(mails).toHaveLength(1);
  });

  it('refuses an admin who already joined, a deactivated one and an inactive business', async () => {
    const tenant = await makeTenant('Refusals Co');
    const active = await makeMember(tenant, 'active@refusals.example', 'admin');
    const gone = await makeMember(tenant, 'gone@refusals.example', 'admin', 'deactivated');
    const invited = await makeMember(tenant, 'invited@refusals.example', 'admin', 'invited');
    const joined = await resend(tenant.id, active.id);
    expect(joined.status).toBe(409);
    expect(joined.text).toContain('already accepted');
    expect((await resend(tenant.id, gone.id)).status).toBe(409);
    tenant.status = 'suspended';
    await tenant.save();
    expect((await resend(tenant.id, invited.id)).status).toBe(409);
    expect(mails).toHaveLength(0);
    expect(await liveInvites(active.id)).toBe(0);
  });

  it("answers one 404 for an agent, another business's admin, and someone who doesn't exist", async () => {
    const tenant = await makeTenant('Here Co');
    const elsewhere = await makeTenant('Elsewhere Co');
    const agent = await makeMember(tenant, 'agent@here.example', 'agent', 'invited');
    const foreign = await makeMember(elsewhere, 'admin@elsewhere.example', 'admin', 'invited');
    const id = tenant.id;
    const answers = [
      await resend(id, agent.id),
      await resend(id, foreign.id),
      await resend(id, 'f'.repeat(24)),
      await resend('f'.repeat(24), foreign.id),
    ];
    for (const res of answers) {
      expect(res.status).toBe(404);
      expect(res.text).not.toContain('@');
    }
    expect(new Set(answers.map((r) => errorOf(r).code))).toEqual(new Set(['NOT_FOUND']));
    expect((await resend(id, 'nope')).status).toBe(400);
    expect(mails).toHaveLength(0);
  });

  it('makes the owner wait between two sends to the same person', async () => {
    const { tenant, admin } = await created('Patient Co', 'asha@patient.example');
    const token = tokenFromMail(mails[0]);
    const res = await resend(tenant.id, admin.id);
    expect(res.status).toBe(429);
    expect(errorOf(res).code).toBe('RATE_LIMIT_EXCEEDED');
    expect(res.text).toMatch(/Wait \d+ seconds/);
    expect(mails).toHaveLength(1);
    expect((await accept(token)).status).toBe(200); // the link already sent is untouched
  });

  it('limits resends per hour for each platform owner', async () => {
    const limited = createTestApp({
      mailer,
      rateLimits: { authPerMinute: 1_000, inviteResendsPerHour: 2 },
    }).app;
    const tenant = await makeTenant('Limited Co');
    const people: TestUser[] = [];
    for (const n of [1, 2, 3]) {
      people.push(await makeMember(tenant, `a${String(n)}@limited.example`, 'admin', 'invited'));
    }
    const statuses: number[] = [];
    for (const p of people) {
      statuses.push((await resend(tenant.id, p.id, owner, limited)).status);
    }
    expect(statuses).toEqual([200, 200, 429]);
    expect(mails).toHaveLength(2);
  });

  it('several resends at once: one email, one live link', async () => {
    const { tenant, admin } = await created('Rush Co', 'asha@rush.example');
    await waitOut(admin.id);
    const all = await Promise.all(Array.from({ length: 5 }, () => resend(tenant.id, admin.id)));
    expect(all.map((r) => r.status).sort()).toEqual([200, 429, 429, 429, 429]);
    expect(mails).toHaveLength(2);
    expect(await liveInvites(admin.id)).toBe(1);
    expect((await accept(tokenFromMail(mails[1]))).status).toBe(200);
  });

  it("a business admin's own simultaneous invites also leave one live link", async () => {
    const tenant = await makeTenant('Team Rush Co');
    const admin = await makeMember(tenant, 'admin@teamrush.example', 'admin');
    const invite = () =>
      request(app)
        .post('/api/v1/team/invites')
        .set(admin.headers)
        .send({ email: 'new@teamrush.example', name: 'New', role: 'agent' });
    await invite();
    const all = await Promise.all([invite(), invite(), invite()]);
    expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
    const user = await inTenant(tenant, () =>
      User.findOne({ email: 'new@teamrush.example' }).orFail(),
    );
    expect(await liveInvites(user.id)).toBe(1);
  });

  it('accepting while a resend runs leaves an active user and no live link, or a new link', async () => {
    for (let i = 0; i < 6; i += 1) {
      mails.length = 0;
      const { tenant, admin } = await created(`Cross ${String(i)}`, `a@cross${String(i)}.example`);
      await waitOut(admin.id);
      const [accepted, resent] = await Promise.all([
        accept(tokenFromMail(mails[0])),
        resend(tenant.id, admin.id),
      ]);
      const now = await firstAdmin(tenant.id);
      if (accepted.status === 200) {
        expect(now.status).toBe('active');
        expect(await liveInvites(admin.id)).toBe(0);
        expect(resent.status).toBe(409);
      } else {
        expect(accepted.status).toBe(400);
        expect(now.status).toBe('invited');
        expect(resent.status).toBe(200);
        expect(await liveInvites(admin.id)).toBe(1);
      }
    }
  });
});

describe('creating a business', () => {
  const count = (name: string) => Tenant.countDocuments({ name });
  const userWith = (email: string) => unscoped(() => User.findOne({ email }));

  it('creates one business with one invited admin that belongs to it', async () => {
    const { tenant, admin, inviteEmailSent, auditRecorded } = await created(
      'Whole Co',
      'asha@whole.example',
    );
    expect({ inviteEmailSent, auditRecorded }).toEqual({
      inviteEmailSent: true,
      auditRecorded: true,
    });
    const user = await userWith('asha@whole.example');
    expect(user?.tenantId.toString()).toBe(tenant.id);
    expect(user).toMatchObject({ id: admin.id, role: 'admin', status: 'invited' });
    const invite = await unscoped(() => Invite.findOne({ userId: admin.id }).orFail());
    expect(invite.tenantId.toString()).toBe(tenant.id);
  });

  it('keeps the business when the email fails, ready to be sent again', async () => {
    mailFailure = 'EAUTH';
    const { tenant, admin, inviteEmailSent } = await created('Kept Co', 'asha@kept.example');
    expect(inviteEmailSent).toBe(false);
    expect(await count('Kept Co')).toBe(1);
    mailFailure = null;
    await waitOut(admin.id);
    await resend(tenant.id, admin.id);
    expect((await accept(tokenFromMail(mails[0]))).status).toBe(200);
  });

  it('creates and sends nothing when the audit entry fails, so a retry simply works', async () => {
    vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('audit down'));
    const body = { name: 'Retry Co', adminEmail: 'asha@retry.example' };
    expect((await create(body)).status).toBe(500);
    expect(mails).toHaveLength(0);
    expect(await count('Retry Co')).toBe(0);
    expect(await userWith('asha@retry.example')).toBeNull();
    expect((await create(body)).status).toBe(201);
  });

  it('reports a business as created when only the delivery entry fails', async () => {
    const real = AuditLog.create.bind(AuditLog) as (doc: { action: string }) => Promise<unknown>;
    vi.spyOn(AuditLog, 'create').mockImplementation(((doc: { action: string }) =>
      doc.action === 'tenant.invite_delivery'
        ? Promise.reject(new Error('audit down'))
        : real(doc)) as never);
    const { tenant, inviteEmailSent, auditRecorded } = await created(
      'Partly Co',
      'asha@partly.example',
    );
    expect({ inviteEmailSent, auditRecorded }).toEqual({
      inviteEmailSent: true,
      auditRecorded: false,
    });
    expect((await firstAdmin(tenant.id)).invitation?.status).toBe('pending');
  });

  it.each([
    ['the admin', User],
    ['the invite', Invite],
  ] as const)('leaves nothing behind when saving %s fails', async (_what, model) => {
    vi.spyOn(model as typeof User, 'create').mockRejectedValueOnce(new Error('disk full'));
    const invitesBefore = await unscoped(() => Invite.countDocuments({}));
    const res = await create({ name: 'Broken Co', adminEmail: 'asha@broken.example' });
    expect(res.status).toBe(500);
    expect(await count('Broken Co')).toBe(0);
    expect(await userWith('asha@broken.example')).toBeNull();
    expect(await unscoped(() => Invite.countDocuments({}))).toBe(invitesBefore);
    expect(mails).toHaveLength(0);
  });

  it('gives simultaneous businesses with one name different slugs', async () => {
    const all = await Promise.all(
      [1, 2, 3, 4].map((n) =>
        create({ name: 'Twin Co', adminEmail: `asha${String(n)}@twin.example` }),
      ),
    );
    expect(all.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    const slugs = all.map((r) => dataOf<Created>(r).tenant.slug);
    expect(new Set(slugs).size).toBe(4);
    for (const slug of slugs) expect(slug).toMatch(/^twin-co(-\d+)?$/);
  });

  it('starts over when the unique index refuses the slug, and gives up on a lasting clash', async () => {
    await created('Clash Co', 'asha1@clash.example');
    // The free-slug check misses the other business, as it can in a race.
    const exists = vi.spyOn(Tenant, 'exists');
    exists.mockResolvedValueOnce(null);
    expect((await created('Clash Co', 'asha2@clash.example')).tenant.slug).toBe('clash-co-2');
    exists.mockResolvedValue(null);
    expect((await create({ name: 'Clash Co', adminEmail: 'asha3@clash.example' })).status).toBe(
      500,
    );
    exists.mockRestore();
    expect(await count('Clash Co')).toBe(2);
    expect(await userWith('asha3@clash.example')).toBeNull();
  });

  it('the same request twice, or at once, creates one business and says it exists', async () => {
    const body = { name: 'Once Co', adminEmail: 'asha@once.example' };
    const all = await Promise.all([create(body), create(body), create(body)]);
    expect(all.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await count('Once Co')).toBe(1);
    expect(mails).toHaveLength(1);
    const again = await create({ ...body, name: 'ONCE co' });
    expect(again.status).toBe(409);
    const tenant: TenantDocument = await Tenant.findOne({ name: 'Once Co' }).orFail();
    expect(errorOf(again).details).toEqual({ existingTenantId: tenant.id });
    expect(again.text).toContain('already created');
  });

  it('refuses an email in use elsewhere without saying where', async () => {
    await created('Taken Co', 'asha@taken.example');
    const res = await create({ name: 'Other Co', adminEmail: 'asha@taken.example' });
    expect(res.status).toBe(409);
    expect(errorOf(res).details).toBeUndefined();
    expect(res.text).not.toContain('Taken Co');
    expect(await count('Other Co')).toBe(0);
  });
});

// Batch B, end to end: when an email can't be delivered, the API says so where it reports
// delivery, keeps what it saved consistent, and never sends or stores the same thing twice.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withoutTenantScope } from '../db/tenantContext.js';
import { dataOf, inTenant, makeMember, makeTenant, type TestUser } from '../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../test/memoryMongo.js';
import { createTestApp } from '../test/testApp.js';
import { AuditLog } from '../modules/audit/auditLog.model.js';
import { EmailVerification } from '../modules/auth/emailVerification.model.js';
import { Invite } from '../modules/auth/invite.model.js';
import type { TenantDocument } from '../modules/tenants/tenant.model.js';
import { User } from '../modules/users/user.model.js';
import { MailDeliveryError, type MailMessage } from './mailer.js';

let delivering = false;
const delivered: MailMessage[] = [];
let attempted = 0;
const { app } = createTestApp({
  mailer: {
    send(message) {
      attempted += 1;
      if (!delivering) {
        return Promise.reject(
          new MailDeliveryError(
            {
              code: 'ETIMEDOUT',
              responseCode: null,
              timeoutType: 'GREETING_TIMEOUT',
              retryable: true,
            },
            3,
          ),
        );
      }
      delivered.push(message);
      return Promise.resolve();
    },
  },
});

let tenant: TenantDocument;
let admin: TestUser;

beforeAll(async () => {
  await startMemoryMongo();
  tenant = await makeTenant('Mail Co');
  admin = await makeMember(tenant, 'admin@mail.example', 'admin');
}, 180_000);

afterAll(async () => {
  await stopMemoryMongo();
});

describe('a failed invitation email', () => {
  it('reports inviteEmailSent false, keeps one usable invite, and audits the failure', async () => {
    delivering = false;
    const email = 'invitee@mail.example';
    const res = await request(app)
      .post('/api/v1/team/invites')
      .set(admin.headers)
      .send({ email, name: 'Invitee', role: 'agent' });
    expect(res.status).toBe(201);
    expect(dataOf<{ inviteEmailSent: boolean }>(res).inviteEmailSent).toBe(false);

    const user = await inTenant(tenant, () => User.findOne({ email }).orFail());
    expect(user.status).toBe('invited');
    expect(await inTenant(tenant, () => Invite.countDocuments({ userId: user._id }))).toBe(1);
    const audit = await inTenant(tenant, () =>
      AuditLog.findOne({ action: 'user.invite', 'target.id': user._id }).orFail(),
    );
    expect(audit.meta).toMatchObject({ inviteEmailSent: false });
    expect(JSON.stringify(audit.meta)).not.toContain(email);

    // The admin resends once the mail server is back: one email, still one invite.
    delivering = true;
    const sentBefore = delivered.length;
    const again = await request(app)
      .post('/api/v1/team/invites')
      .set(admin.headers)
      .send({ email, name: 'Invitee', role: 'agent' });
    expect(again.status).toBe(200);
    expect(dataOf<{ inviteEmailSent: boolean; resent: boolean }>(again)).toMatchObject({
      inviteEmailSent: true,
      resent: true,
    });
    expect(delivered.length).toBe(sentBefore + 1);
    expect(await inTenant(tenant, () => Invite.countDocuments({ userId: user._id }))).toBe(1);
  });

  it('a failed resend leaves the earlier link replaced, not two live links', async () => {
    delivering = true;
    const email = 'second@mail.example';
    const body = { email, name: 'Second', role: 'agent' };
    expect(
      (await request(app).post('/api/v1/team/invites').set(admin.headers).send(body)).status,
    ).toBe(201);
    delivering = false;
    const again = await request(app).post('/api/v1/team/invites').set(admin.headers).send(body);
    expect(dataOf<{ inviteEmailSent: boolean }>(again).inviteEmailSent).toBe(false);
    const user = await inTenant(tenant, () => User.findOne({ email }).orFail());
    expect(await inTenant(tenant, () => Invite.countDocuments({ userId: user._id }))).toBe(1);
  });
});

describe('a failed sign-up verification email', () => {
  it('answers exactly like a delivered one (no enumeration), and the business is saved once', async () => {
    delivering = false;
    const before = attempted;
    const email = 'owner@mail-signup.example';
    const res = await request(app).post('/api/v1/auth/signup').send({
      businessName: 'Undelivered Co',
      industry: 'education',
      name: 'Owner',
      email,
      phone: '98100 77001',
      password: 'Correct-horse-battery-1',
    });
    expect(res.status).toBe(202);
    expect(attempted).toBe(before + 1); // one send (the mailer itself retries; no second call)
    const owner = await withoutTenantScope('test: owner', () => User.findOne({ email }).orFail());
    expect(owner.emailVerified).toBe(false);
    const links = await withoutTenantScope('test: links', () =>
      EmailVerification.countDocuments({ userId: owner._id }),
    );
    expect(links).toBe(1);
  });
});

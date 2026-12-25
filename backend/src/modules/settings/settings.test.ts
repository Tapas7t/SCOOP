import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  dataOf,
  errorOf,
  inTenant,
  makeMember,
  makeTenant,
  type TestUser,
} from '../../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp } from '../../test/testApp.js';
import { purgeDeletedBusinesses, purgeDeletedLeads } from '../../jobs/purgeDeleted.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { Session } from '../auth/session.model.js';
import { Activity } from '../leads/activity.model.js';
import { Lead } from '../leads/lead.model.js';
import { Tenant, type TenantDocument } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';

const { app } = createTestApp();
let tenantA: TenantDocument;
let tenantB: TenantDocument;
let adminA: TestUser;
let agentA: TestUser;
let adminB: TestUser;

const patch = (who: TestUser, body: object) =>
  request(app).patch('/api/v1/settings').set(who.headers).send(body);

beforeAll(async () => {
  await startMemoryMongo();
  tenantA = await makeTenant('Settings A');
  tenantB = await makeTenant('Settings B');
  adminA = await makeMember(tenantA, 'admin@settings-a.example', 'admin');
  agentA = await makeMember(tenantA, 'agent@settings-a.example', 'agent');
  adminB = await makeMember(tenantB, 'admin@settings-b.example', 'admin');
}, 180_000);

afterAll(stopMemoryMongo);

describe('PATCH /settings: business details and lists (SET-1, SET-2)', () => {
  it('saves name, time zone, country, currency and lists, and audits only what changed', async () => {
    const res = await patch(adminA, {
      name: '  Acme Homes  ',
      timezone: 'Asia/Dubai',
      country: 'AE',
      currency: 'AED',
      leadSources: ['Website', 'Walk-in'],
      lostReasons: ['Price', 'Other'],
    });
    expect(res.status).toBe(200);
    expect(dataOf<Record<string, unknown>>(res)).toMatchObject({
      name: 'Acme Homes',
      timezone: 'Asia/Dubai',
      country: 'AE',
      currency: 'AED',
      leadSources: ['Website', 'Walk-in'],
      lostReasons: ['Price', 'Other'],
    });
    const audit = await inTenant(tenantA, () =>
      AuditLog.findOne({ action: 'settings.update' }).sort({ _id: -1 }).orFail(),
    );
    expect(Object.keys(audit.meta as object).sort()).toEqual([
      'country',
      'currency',
      'leadSources',
      'lostReasons',
      'name',
      'timezone',
    ]);
    expect((audit.meta as { name: unknown }).name).toEqual({
      from: 'Settings A',
      to: 'Acme Homes',
    });

    // Another business is untouched.
    const other = await request(app).get('/api/v1/settings').set(adminB.headers);
    expect(dataOf<{ timezone: string }>(other).timezone).toBe('Asia/Kolkata');
  });

  it('rejects bad values', async () => {
    for (const body of [
      { timezone: 'Mars/Olympus' },
      { country: 'india' },
      { currency: 'XYZ1' },
      { currency: 'ABC' },
      { name: 'A' },
      { leadSources: ['Web', 'web'] },
      { leadSources: [''] },
      { lostReasons: [] },
      { leadSources: Array.from({ length: 51 }, (_, i) => `S${String(i)}`) },
      { status: 'deleted' },
      {},
    ]) {
      const res = await patch(adminA, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
    }
    expect((await patch(agentA, { name: 'Agent Co' })).status).toBe(403);
  });
});

describe('POST /settings/delete-business (SET-4)', () => {
  it('needs the exact business name and an admin', async () => {
    const wrong = await request(app)
      .post('/api/v1/settings/delete-business')
      .set(adminB.headers)
      .send({ confirmName: 'Settings' });
    expect(wrong.status).toBe(400);
    expect(errorOf(wrong).code).toBe('CONFIRM_TEXT_MISMATCH');
    const agent = await request(app)
      .post('/api/v1/settings/delete-business')
      .set(agentA.headers)
      .send({ confirmName: 'Acme Homes' });
    expect(agent.status).toBe(403);
    expect((await Tenant.findById(tenantB.id).orFail()).status).toBe('active');
  });

  it('soft-deletes, ends every session, and the purge job removes the data after 30 days', async () => {
    const doomed = await makeTenant('Doomed Co');
    const owner = await makeMember(doomed, 'owner@doomed.example', 'admin');
    await inTenant(doomed, async () => {
      const lead = await Lead.create({ name: 'Doomed lead', phoneE164: '+919811111111' });
      await Activity.create({ leadId: lead._id, type: 'note', payload: { text: 'hi' } });
      await Session.create({
        userId: owner.user._id,
        refreshTokenHash: 'x'.repeat(64),
        expiresAt: new Date(Date.now() + 86_400_000),
      });
    });
    const keep = await inTenant(tenantB, () =>
      Lead.create({ name: 'Survivor', phoneE164: '+919822222222' }),
    );

    const res = await request(app)
      .post('/api/v1/settings/delete-business')
      .set(owner.headers)
      .send({ confirmName: ' doomed co ' });
    expect(res.status).toBe(200);
    expect(res.headers['set-cookie']?.[0]).toMatch(/^scoop_rt=;/);
    const tenant = await Tenant.findById(doomed.id).orFail();
    expect(tenant.status).toBe('deleted');
    expect(tenant.deletedAt).toBeInstanceOf(Date);
    expect(await Session.collection.countDocuments({ tenantId: doomed._id })).toBe(0);

    // Signed out: the same token is now refused.
    const after = await request(app).get('/api/v1/leads').set(owner.headers);
    expect(after.status).toBe(401);

    // Not yet: 29 days on, nothing is purged.
    const deletedAt = tenant.deletedAt ?? new Date();
    expect(await purgeDeletedBusinesses(new Date(deletedAt.getTime() + 29 * 86_400_000))).toBe(0);
    expect(await Lead.collection.countDocuments({ tenantId: doomed._id })).toBe(1);

    // 30 days on: every document of that business is gone, other businesses keep theirs.
    expect(await purgeDeletedBusinesses(new Date(deletedAt.getTime() + 30 * 86_400_000))).toBe(1);
    expect(await Tenant.collection.countDocuments({ _id: doomed._id })).toBe(0);
    for (const model of [Lead, Activity, User]) {
      expect(await model.collection.countDocuments({ tenantId: doomed._id })).toBe(0);
    }
    // The business's own audit entries go too; only the purge's own system record remains.
    const audit = await AuditLog.collection.find({ tenantId: doomed._id }).toArray();
    expect(audit.map((a) => `${String(a.actorType)} ${String(a.action)}`)).toEqual([
      'system tenant.purge',
    ]);
    expect(await Lead.collection.countDocuments({ _id: keep._id })).toBe(1);
  });

  it('purges leads soft-deleted more than 30 days ago, with their history', async () => {
    const [old, recent] = await inTenant(tenantB, () =>
      Lead.create([
        { name: 'Old bin', phoneE164: '+919833333333', isDeleted: true },
        { name: 'New bin', phoneE164: '+919844444444', isDeleted: true },
      ]),
    );
    await Lead.collection.updateOne(
      { _id: old?._id },
      { $set: { deletedAt: new Date(Date.now() - 31 * 86_400_000) } },
    );
    await Lead.collection.updateOne({ _id: recent?._id }, { $set: { deletedAt: new Date() } });
    await inTenant(tenantB, () => Activity.create({ leadId: old?._id, type: 'deleted' }));
    expect(await purgeDeletedLeads()).toBe(1);
    expect(await Lead.collection.countDocuments({ _id: old?._id })).toBe(0);
    expect(await Activity.collection.countDocuments({ leadId: old?._id })).toBe(0);
    expect(await Lead.collection.countDocuments({ _id: recent?._id })).toBe(1);
  });
});

import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditLog } from '../audit/auditLog.model.js';
import { FollowUp } from '../followUps/followUp.model.js';
import { dataOf, inTenant, makeMember, makeTenant, type TestUser } from '../../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp } from '../../test/testApp.js';
import type { TenantDocument } from '../tenants/tenant.model.js';
import { Activity } from './activity.model.js';
import { Lead } from './lead.model.js';

const { app } = createTestApp();
let tenant: TenantDocument;
let admin: TestUser;
let agent: TestUser;

beforeAll(async () => {
  await startMemoryMongo();
  tenant = await makeTenant('Privacy Co');
  admin = await makeMember(tenant, 'admin@privacy.example', 'admin');
  agent = await makeMember(tenant, 'agent@privacy.example', 'agent');
}, 180_000);

afterAll(stopMemoryMongo);

describe('POST /leads/:id/erase (PRD §8: erase personal data on request)', () => {
  it('removes contact fields and quoted text, keeps the history, marks do-not-call', async () => {
    const lead = await inTenant(tenant, async () => {
      const l = await Lead.create({
        name: 'Ravi Kumar',
        phoneE164: '+919812345678',
        email: 'ravi@example.com',
        city: 'Pune',
        extra: { Budget: '50L' },
        status: 'lost',
        assignedTo: agent.user._id,
      });
      await Activity.create({
        leadId: l._id,
        type: 'note',
        payload: { text: 'Ravi said call at 6' },
      });
      await Activity.create({
        leadId: l._id,
        type: 'status_changed',
        payload: { from: 'new', to: 'lost' },
      });
      await FollowUp.create({
        leadId: l._id,
        agentId: agent.user._id,
        dueAt: new Date(Date.now() + 3_600_000),
        note: 'Ask Ravi about the flat',
      });
      return l;
    });

    expect(
      (await request(app).post(`/api/v1/leads/${lead.id}/erase`).set(agent.headers)).status,
    ).toBe(403);
    const res = await request(app).post(`/api/v1/leads/${lead.id}/erase`).set(admin.headers);
    expect(res.status).toBe(200);
    expect(dataOf<Record<string, unknown>>(res)).toMatchObject({
      name: 'Erased lead',
      phoneE164: null,
      email: null,
      city: null,
      doNotCall: true,
      status: 'lost',
    });

    const raw = await Lead.collection.findOne({ _id: lead._id });
    expect(JSON.stringify(raw)).not.toMatch(/Ravi|9812345678|ravi@|Pune|50L/);
    const history = await Activity.collection.find({ leadId: lead._id }).toArray();
    expect(history.length).toBe(3); // note + status change kept, plus the erase entry
    expect(JSON.stringify(history)).not.toContain('Ravi');
    const fu = await FollowUp.collection.findOne({ leadId: lead._id });
    expect(fu?.note).toBeNull();
    const audit = await inTenant(tenant, () => AuditLog.findOne({ action: 'lead.erase' }).orFail());
    expect(String(audit.target?.id)).toBe(lead.id);
  });
});

describe('GET /users/me/export (data portability)', () => {
  it("downloads the user's own data and audits it", async () => {
    const res = await request(app).get('/api/v1/users/me/export').set(agent.headers);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toBe('attachment; filename="scoop-my-data.json"');
    const data = dataOf<{
      business: string;
      profile: Record<string, unknown>;
      sessions: unknown[];
      actionsByType: Record<string, number>;
    }>(res);
    expect(data.business).toBe('Privacy Co');
    expect(data.profile).toMatchObject({ email: 'agent@privacy.example', role: 'agent' });
    expect(data.profile).not.toHaveProperty('passwordHash');
    expect(res.text).not.toMatch(/refreshTokenHash|passwordHash/);
    expect(Array.isArray(data.sessions)).toBe(true);
    const audit = await inTenant(tenant, () =>
      AuditLog.findOne({ action: 'user.export' }).orFail(),
    );
    expect(String(audit.actorId)).toBe(agent.id);
  });
});

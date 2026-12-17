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
import { Activity } from '../leads/activity.model.js';
import { Lead } from '../leads/lead.model.js';
import { Tenant, type TenantDocument } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';

const { app } = createTestApp();
let counter = 0;
const unique = (p: string) => `${p}${String(++counter)}@dist.example`;
let phone = 9_700_000_000;

async function business(agentCount: number) {
  const tenant = await makeTenant(`Dist ${String(++counter)}`);
  const admin = await makeMember(tenant, unique('admin'), 'admin');
  const agents: TestUser[] = [];
  for (let i = 0; i < agentCount; i += 1)
    agents.push(await makeMember(tenant, unique('agent'), 'agent'));
  // Rotation order is by id; creation order gives ascending ids.
  return { tenant, admin, agents };
}

async function newLeads(tenant: TenantDocument, n: number) {
  const leads = await inTenant(tenant, () =>
    Lead.insertMany(
      Array.from({ length: n }, (_, i) => ({
        name: `Lead ${String(i)}`,
        phoneE164: `+91${String(++phone)}`,
      })),
    ),
  );
  return leads.map((l) => l.id);
}

async function autoAssign(admin: TestUser, leadIds: string[]) {
  return request(app)
    .post('/api/v1/leads/assign')
    .set(admin.headers)
    .send({ leadIds, agentId: 'auto' });
}

async function ownersOf(tenant: TenantDocument, ids: string[]) {
  const leads = await inTenant(tenant, () => Lead.find({ _id: { $in: ids } }).sort({ _id: 1 }));
  return leads.map((l) => l.assignedTo?.toString() ?? null);
}

beforeAll(async () => {
  await startMemoryMongo();
}, 180_000);

afterAll(async () => {
  await stopMemoryMongo();
});

describe('round-robin distribution', () => {
  it('shares leads evenly and logs every assignment', async () => {
    const { tenant, admin, agents } = await business(3);
    const ids = await newLeads(tenant, 9);
    const res = await autoAssign(admin, ids);
    expect(res.status).toBe(200);
    expect(dataOf<{ assigned: number }>(res).assigned).toBe(9);
    const owners = await ownersOf(tenant, ids);
    for (const agent of agents) expect(owners.filter((o) => o === agent.id)).toHaveLength(3);
    // In order: a1, a2, a3, a1, ...
    expect(owners.slice(0, 4)).toEqual([
      agents[0]?.id,
      agents[1]?.id,
      agents[2]?.id,
      agents[0]?.id,
    ]);

    const activities = await inTenant(tenant, () => Activity.find({ type: 'assigned' }));
    expect(activities).toHaveLength(9);
    expect(activities[0]?.payload).toMatchObject({ reason: 'manual', method: 'round_robin' });
  });

  it('continues the rotation across requests (pointer saved on the business)', async () => {
    const { tenant, admin, agents } = await business(3);
    const first = await newLeads(tenant, 2);
    await autoAssign(admin, first);
    const fresh = await Tenant.findById(tenant._id);
    expect(fresh?.rrPointer?.toString()).toBe(agents[1]?.id);
    const second = await newLeads(tenant, 2);
    await autoAssign(admin, second);
    expect(await ownersOf(tenant, second)).toEqual([agents[2]?.id, agents[0]?.id]);
  });

  it('skips away agents and agents at their cap (own or business default)', async () => {
    const { tenant, admin, agents } = await business(4);
    const [capped, away, defaulted, free] = agents;
    await inTenant(tenant, async () => {
      await User.updateOne({ _id: capped?.user._id }, { leadCap: 1 });
      await User.updateOne({ _id: away?.user._id }, { availability: 'away' });
      await User.updateOne({ _id: free?.user._id }, { leadCap: 100 });
    });
    // Business default cap 2 applies to agents without their own cap ("defaulted").
    const settings = await request(app)
      .patch('/api/v1/settings')
      .set(admin.headers)
      .send({ openLeadCap: 2 });
    expect(settings.status).toBe(200);

    const ids = await newLeads(tenant, 8);
    const res = await autoAssign(admin, ids);
    expect(res.status).toBe(200);
    const owners = await ownersOf(tenant, ids);
    expect(owners.filter((o) => o === capped?.id)).toHaveLength(1);
    expect(owners.filter((o) => o === away?.id)).toHaveLength(0);
    expect(owners.filter((o) => o === defaulted?.id)).toHaveLength(2);
    expect(owners.filter((o) => o === free?.id)).toHaveLength(5);
  });

  it('answers 409 NO_ELIGIBLE_AGENT and changes nothing when nobody can take leads', async () => {
    const { tenant, admin, agents } = await business(1);
    await inTenant(tenant, () =>
      User.updateOne({ _id: agents[0]?.user._id }, { availability: 'away' }),
    );
    const ids = await newLeads(tenant, 2);
    const res = await autoAssign(admin, ids);
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('NO_ELIGIBLE_AGENT');
    expect(await ownersOf(tenant, ids)).toEqual([null, null]);
  });

  it("never assigns another business's leads", async () => {
    const one = await business(1);
    const other = await business(1);
    const foreign = await newLeads(other.tenant, 2);
    const res = await autoAssign(one.admin, foreign);
    expect(res.status).toBe(200);
    expect(dataOf<{ notFound: number; assigned: number }>(res)).toMatchObject({
      notFound: 2,
      assigned: 0,
    });
    expect(await ownersOf(other.tenant, foreign)).toEqual([null, null]);
  });
});

describe('GET/PATCH /settings', () => {
  it('is admin-only and validates the cap', async () => {
    const { admin, agents } = await business(1);
    const agent = agents[0];
    if (!agent) throw new Error('no agent');
    expect((await request(app).get('/api/v1/settings').set(agent.headers)).status).toBe(403);
    const bad = await request(app)
      .patch('/api/v1/settings')
      .set(admin.headers)
      .send({ openLeadCap: -1 });
    expect(bad.status).toBe(400);
    const cleared = await request(app)
      .patch('/api/v1/settings')
      .set(admin.headers)
      .send({ openLeadCap: null });
    expect(dataOf<{ openLeadCap: number | null }>(cleared).openLeadCap).toBeNull();
  });
});

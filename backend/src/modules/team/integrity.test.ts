// Batch C: races that could break the business's invariants, and what the purge must keep.
// Each race is made deterministic: the first operation is held inside its transaction, right
// after its check, while the second one runs. Without the team lock (teamLock.ts) both checks
// pass and the invariant breaks; with it, the second operation waits, re-checks and refuses.
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { inTransactionNow } from '../../db/transaction.js';
import { dataOf, inTenant, makeMember, makeTenant, type TestUser } from '../../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp } from '../../test/testApp.js';
import { purgeDeletedBusinesses } from '../../jobs/purgeDeleted.js';
import { recordPlatformAudit, recordUserAudit } from '../audit/audit.service.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { Lead } from '../leads/lead.model.js';
import { OPEN_STATUSES } from '../leads/lead.rules.js';
import { Tenant } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';

const { app } = createTestApp();
let counter = 0;
const email = (prefix: string) => `${prefix}${String(++counter)}@integrity.example`;
const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

beforeAll(async () => {
  await startMemoryMongo();
}, 180_000);

afterAll(async () => {
  await stopMemoryMongo();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * Holds calls to model[method] made inside a transaction and matching `match`: each waits until
 * a second one arrives or `holdMs` passes. Resolves `reached` at the first such call.
 */
function gate(
  model: object,
  method: string,
  match: (filter: Record<string, unknown>) => boolean,
  holdMs = 400,
) {
  const target = model as Record<string, (...args: unknown[]) => unknown>;
  const original = (target[method] as (...args: unknown[]) => unknown).bind(model);
  let arrivals = 0;
  let releaseBoth!: () => void;
  const both = new Promise<void>((resolve) => {
    releaseBoth = resolve;
  });
  let markReached!: () => void;
  const reached = new Promise<void>((resolve) => {
    markReached = resolve;
  });
  vi.spyOn(target, method).mockImplementation((...args: unknown[]) => {
    const filter = (args[0] ?? {}) as Record<string, unknown>;
    if (!inTransactionNow() || !match(filter)) return original(...args);
    arrivals += 1;
    markReached();
    if (arrivals >= 2) releaseBoth();
    return (async () => {
      await Promise.race([both, sleep(holdMs)]);
      return await original(...args);
    })();
  });
  return { reached };
}

async function twoAdmins() {
  const tenant = await makeTenant(`Integrity ${String(++counter)}`);
  const a = await makeMember(tenant, email('admin-a'), 'admin');
  const b = await makeMember(tenant, email('admin-b'), 'admin');
  return { tenant, a, b };
}

const activeAdmins = (tenant: Awaited<ReturnType<typeof makeTenant>>) =>
  inTenant(tenant, () => User.countDocuments({ role: 'admin', status: 'active' }));

const isAdminCount = (filter: Record<string, unknown>) =>
  filter.role === 'admin' && filter.status === 'active';

describe('the last active admin (audit M2)', () => {
  it('two admins demoting each other at once: one succeeds, one is refused', async () => {
    const { tenant, a, b } = await twoAdmins();
    gate(User, 'countDocuments', isAdminCount);
    const demote = (actor: TestUser, target: TestUser) =>
      request(app).patch(`/api/v1/team/${target.id}`).set(actor.headers).send({ role: 'agent' });

    const results = await Promise.all([demote(a, b), demote(b, a)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
    const refused = results.find((r) => r.status === 403);
    expect((refused?.body as { error: { code: string } }).error.code).toBe('CANNOT_SELF_DEMOTE');
    expect(await activeAdmins(tenant)).toBe(1);
  }, 30_000);

  it('two admins deactivating each other at once: one succeeds, one is refused', async () => {
    const { tenant, a, b } = await twoAdmins();
    gate(User, 'countDocuments', isAdminCount);
    const deactivate = (actor: TestUser, target: TestUser) =>
      request(app)
        .post(`/api/v1/team/${target.id}/deactivate`)
        .set(actor.headers)
        .send({ handover: 'redistribute' });

    const results = await Promise.all([deactivate(a, b), deactivate(b, a)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
    expect(await activeAdmins(tenant)).toBe(1);
  }, 30_000);

  it('a demotion and a deactivation of the other admin at once still leave one admin', async () => {
    const { tenant, a, b } = await twoAdmins();
    gate(User, 'countDocuments', isAdminCount);
    const results = await Promise.all([
      request(app).patch(`/api/v1/team/${b.id}`).set(a.headers).send({ role: 'agent' }),
      request(app)
        .post(`/api/v1/team/${a.id}/deactivate`)
        .set(b.headers)
        .send({ handover: 'redistribute' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
    expect(await activeAdmins(tenant)).toBe(1);
  }, 30_000);

  it('still lets an admin demote another while a third admin remains', async () => {
    const { tenant, a, b } = await twoAdmins();
    await makeMember(tenant, email('admin-c'), 'admin');
    const results = await Promise.all([
      request(app).patch(`/api/v1/team/${b.id}`).set(a.headers).send({ role: 'agent' }),
      request(app).patch(`/api/v1/team/${a.id}`).set(b.headers).send({ role: 'agent' }),
    ]);
    // Both may go through (the third admin stays), or the second may already be signed out.
    expect(results.some((r) => r.status === 200)).toBe(true);
    expect(await activeAdmins(tenant)).toBeGreaterThanOrEqual(1);
  }, 30_000);
});

describe('assignment while the agent is deactivated (audit L6)', () => {
  async function agentsAndLeads() {
    const tenant = await makeTenant(`Assign ${String(++counter)}`);
    const admin = await makeMember(tenant, email('admin'), 'admin');
    const leaving = await makeMember(tenant, email('leaving'), 'agent');
    const staying = await makeMember(tenant, email('staying'), 'agent');
    const leads = await inTenant(tenant, () =>
      Lead.create([
        { name: 'Race One', phoneE164: `+9198${String(10_000_000 + ++counter)}` },
        { name: 'Race Two', phoneE164: `+9198${String(10_000_000 + ++counter)}` },
      ]),
    );
    return { tenant, admin, leaving, staying, leadIds: leads.map((l) => l.id) };
  }

  const openLeadsOf = (tenant: Awaited<ReturnType<typeof makeTenant>>, agent: TestUser) =>
    inTenant(tenant, () =>
      Lead.countDocuments({
        assignedTo: agent.user._id,
        status: { $in: [...OPEN_STATUSES] },
        isDeleted: false,
      }),
    );

  it('an assignment during the deactivation is refused; the agent holds nothing', async () => {
    const { tenant, admin, leaving, staying, leadIds } = await agentsAndLeads();
    // Hold the deactivation inside its transaction, after it locked the team and checked the
    // handover agent, before it reads the leaving agent's open leads.
    const held = gate(User, 'exists', (f) => String(f._id) === staying.id);
    const deactivation = request(app)
      .post(`/api/v1/team/${leaving.id}/deactivate`)
      .set(admin.headers)
      .send({ handover: staying.id })
      .then((res) => res);
    await held.reached;
    const assignment = await request(app)
      .post('/api/v1/leads/assign')
      .set(admin.headers)
      .send({ leadIds, agentId: leaving.id });
    const deactivated = await deactivation;

    expect(deactivated.status).toBe(200);
    expect(assignment.status).toBe(400);
    expect(await openLeadsOf(tenant, leaving)).toBe(0);
    const user = await inTenant(tenant, () => User.findById(leaving.user._id).orFail());
    expect(user.status).toBe('deactivated');
  }, 30_000);

  it('an assignment that commits first is handed over by the deactivation', async () => {
    const { tenant, admin, leaving, staying, leadIds } = await agentsAndLeads();
    const assigned = await request(app)
      .post('/api/v1/leads/assign')
      .set(admin.headers)
      .send({ leadIds, agentId: leaving.id });
    expect(assigned.status).toBe(200);
    const res = await request(app)
      .post(`/api/v1/team/${leaving.id}/deactivate`)
      .set(admin.headers)
      .send({ handover: staying.id });
    expect(res.status).toBe(200);
    expect(dataOf<{ leadsMoved: number }>(res).leadsMoved).toBe(2);
    expect(await openLeadsOf(tenant, leaving)).toBe(0);
    expect(await openLeadsOf(tenant, staying)).toBe(2);
  }, 30_000);

  it('a lead created for an agent during their deactivation is refused', async () => {
    const { tenant, admin, leaving, staying } = await agentsAndLeads();
    const held = gate(User, 'exists', (f) => String(f._id) === staying.id);
    const deactivation = request(app)
      .post(`/api/v1/team/${leaving.id}/deactivate`)
      .set(admin.headers)
      .send({ handover: staying.id })
      .then((res) => res);
    await held.reached;
    const created = await request(app)
      .post('/api/v1/leads')
      .set(admin.headers)
      .send({ name: 'Late Lead', phone: '98990 12345', assignedTo: leaving.id });
    expect((await deactivation).status).toBe(200);
    expect(created.status).toBe(400);
    expect(await openLeadsOf(tenant, leaving)).toBe(0);
  }, 30_000);
});

describe('purging a deleted business keeps platform audit entries (audit M3)', () => {
  it('removes the business’s own entries, keeps the platform owner’s, records the purge', async () => {
    const tenant = await makeTenant(`Purged ${String(++counter)}`);
    const admin = await makeMember(tenant, email('purged-admin'), 'admin');
    const ownerId = admin.user._id; // any id: the platform owner's, in real use
    await recordPlatformAudit({
      adminId: ownerId.toString(),
      action: 'tenant.approve',
      tenantId: tenant._id,
      target: { type: 'tenant', id: tenant._id },
      meta: { emailSent: true },
      ip: '203.0.113.9',
    });
    await inTenant(tenant, () =>
      recordUserAudit({ actorId: admin.id, action: 'user.invite', meta: { role: 'agent' } }),
    );
    const longAgo = new Date(Date.now() - 31 * 86_400_000);
    await Tenant.updateOne(
      { _id: tenant._id },
      { $set: { status: 'deleted', deletedAt: longAgo } },
    );

    expect(await purgeDeletedBusinesses()).toBeGreaterThanOrEqual(1);

    const left = await AuditLog.collection.find({ tenantId: tenant._id }).toArray();
    const summary = left.map((e) => `${String(e.actorType)} ${String(e.action)}`).sort();
    expect(summary).toEqual(['platform tenant.approve', 'system tenant.purge']);
    expect(await User.collection.countDocuments({ tenantId: tenant._id })).toBe(0);
    const purge = left.find((e) => e.action === 'tenant.purge');
    expect(purge?.meta).toMatchObject({ purgeAfterDays: 30 });
    // Ids and counts only: nothing about the business's people.
    expect(JSON.stringify(left)).not.toContain('purged-admin');
  });
});

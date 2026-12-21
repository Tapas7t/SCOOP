// Phase 2 reliability: the database's duplicate guard, round-robin under concurrency, writes
// that land together (transactions) and who gets credit for a lead's work.
import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  dataOf,
  errorOf,
  inTenant,
  makeMember,
  makeTenant,
  type TestUser,
} from '../../test/fixtures.js';
import { inTransaction } from '../../db/transaction.js';
import { addWorkingHours, workingMsBetween } from '../../utils/workingHours.js';
import { rulesOf } from '../settings/rules.js';
import { dateKeyIn } from '../../utils/timezone.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp } from '../../test/testApp.js';
import { FollowUp } from '../followUps/followUp.model.js';
import { Import } from '../imports/import.model.js';
import type { ReportSummary } from '../reports/reports.service.js';
import { Tenant, type TenantDocument } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import { Activity } from './activity.model.js';
import { Lead } from './lead.model.js';

const { app } = createTestApp();
let counter = 0;
const email = (p: string) => `${p}${String(++counter)}@rel.example`;
let phone = 9_600_000_000;
const nextPhone = () => String(++phone);

/** list[i], or a failed test when it isn't there. */
function at<T>(list: readonly T[], i: number): T {
  const item = list[i];
  if (item === undefined) throw new Error(`Expected an item at ${String(i)}`);
  return item;
}

/** Lead.insertMany without its overloads, so a test can wrap it. */
interface InsertMany {
  insertMany: (...args: unknown[]) => Promise<unknown>;
}

async function business(agentCount: number) {
  const tenant = await makeTenant(`Reliable ${String(++counter)}`);
  const admin = await makeMember(tenant, email('admin'), 'admin');
  const agents: TestUser[] = [];
  for (let i = 0; i < agentCount; i += 1) {
    agents.push(await makeMember(tenant, email('agent'), 'agent'));
  }
  return { tenant, admin, agents };
}

const createLead = (user: TestUser, body: Record<string, unknown>) =>
  request(app).post('/api/v1/leads').set(user.headers).send(body);

const assign = (admin: TestUser, leadIds: string[], agentId: string) =>
  request(app).post('/api/v1/leads/assign').set(admin.headers).send({ leadIds, agentId });

const setStatus = (user: TestUser, id: string, body: Record<string, unknown>) =>
  request(app).post(`/api/v1/leads/${id}/status`).set(user.headers).send(body);

const logCall = (user: TestUser, id: string) =>
  request(app)
    .post(`/api/v1/leads/${id}/activities`)
    .set(user.headers)
    .send({ type: 'call', outcome: 'no_answer' });

const leadsOf = (tenant: TenantDocument, filter: Record<string, unknown> = {}) =>
  inTenant(tenant, () => Lead.find({ isDeleted: false, ...filter }));

/** Uploads and confirms a CSV import, and waits until it has finished. */
async function importCsv(
  admin: TestUser,
  tenant: TenantDocument,
  csv: string,
  duplicatePolicy: 'skip' | 'update',
) {
  const up = await request(app)
    .post('/api/v1/imports')
    .set(admin.headers)
    .attach('file', Buffer.from(csv), 'leads.csv');
  expect(up.status).toBe(201);
  const imp = dataOf<{ id: string; suggestedMapping: Record<string, string | null> }>(up);
  await request(app)
    .post(`/api/v1/imports/${imp.id}/confirm`)
    .set(admin.headers)
    .send({ mapping: imp.suggestedMapping, duplicatePolicy, distribution: 'none' })
    .expect(202);
  await vi.waitFor(
    async () => {
      const done = await inTenant(tenant, () => Import.findById(imp.id));
      expect(done?.status).toBe('completed');
    },
    { timeout: 15_000 },
  );
  return inTenant(tenant, () => Import.findById(imp.id).orFail());
}

beforeAll(async () => {
  await startMemoryMongo();
}, 180_000);

afterAll(async () => {
  await stopMemoryMongo();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('duplicate leads (database guard)', () => {
  it('lets exactly one of many simultaneous creates with the same phone through', async () => {
    const { tenant, admin } = await business(0);
    const number = nextPhone();
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        createLead(admin, { name: `Twin ${String(i)}`, phone: number }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    const refused = results.filter((r) => r.status !== 201);
    expect(refused.map((r) => [r.status, errorOf(r).code])).toEqual(
      Array.from({ length: 5 }, () => [409, 'DUPLICATE_LEAD']),
    );
    expect(await leadsOf(tenant)).toHaveLength(1);
    // The usage counter and the history count only the lead that exists.
    const fresh = await Tenant.findById(tenant._id).orFail();
    expect(fresh.usage?.leads).toBe(1);
    expect(await inTenant(tenant, () => Activity.countDocuments({ type: 'created' }))).toBe(1);
  });

  it('matches emails regardless of case, and two businesses never collide', async () => {
    const a = await business(0);
    const b = await business(0);
    const results = await Promise.all([
      createLead(a.admin, { name: 'One', email: 'Same@Rel.example' }),
      createLead(a.admin, { name: 'Two', email: 'same@rel.example' }),
      createLead(b.admin, { name: 'Other business', email: 'same@rel.example' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 409]);
    expect(await leadsOf(a.tenant)).toHaveLength(1);
    expect(await leadsOf(b.tenant)).toHaveLength(1);
  });

  it('refuses a duplicate at the database even when the service check is skipped', async () => {
    const { tenant } = await business(0);
    const number = `+91${nextPhone()}`;
    await inTenant(tenant, () => Lead.create({ name: 'First', phoneE164: number }));
    await expect(
      inTenant(tenant, () => Lead.create({ name: 'Second', phoneE164: number })),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('ignores missing values, and deleted or erased leads', async () => {
    const { tenant, admin } = await business(0);
    // Many leads without an email (and others without a phone) are fine.
    for (let i = 0; i < 3; i += 1) {
      expect((await createLead(admin, { name: `P${String(i)}`, phone: nextPhone() })).status).toBe(
        201,
      );
      expect(
        (await createLead(admin, { name: `E${String(i)}`, email: email('only') })).status,
      ).toBe(201);
    }
    // A deleted lead's number can be used again; so can an erased lead's.
    const number = nextPhone();
    const first = dataOf<{ id: string }>(await createLead(admin, { name: 'Gone', phone: number }));
    await request(app).delete(`/api/v1/leads/${first.id}`).set(admin.headers).expect(200);
    const second = dataOf<{ id: string }>(await createLead(admin, { name: 'Back', phone: number }));
    await request(app).post(`/api/v1/leads/${second.id}/erase`).set(admin.headers).expect(200);
    expect((await createLead(admin, { name: 'Again', phone: number })).status).toBe(201);
    expect(await leadsOf(tenant, { phoneE164: `+91${number}` })).toHaveLength(1);
  });

  it('answers 409 when two edits race to the same phone number', async () => {
    const { tenant, admin } = await business(0);
    const one = dataOf<{ id: string }>(
      await createLead(admin, { name: 'One', phone: nextPhone() }),
    );
    const two = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Two', phone: nextPhone() }),
    );
    const number = nextPhone();
    const results = await Promise.all(
      [one.id, two.id].map((id) =>
        request(app).patch(`/api/v1/leads/${id}`).set(admin.headers).send({ phone: number }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(errorOf(results.find((r) => r.status === 409) ?? at(results, 0)).code).toBe(
      'DUPLICATE_LEAD',
    );
    expect(await leadsOf(tenant, { phoneE164: `+91${number}` })).toHaveLength(1);
    // The refused edit left no history entry behind.
    expect(await inTenant(tenant, () => Activity.countDocuments({ type: 'edited' }))).toBe(1);
  });

  it('create, edit and import store phone and email the same way, so they match', async () => {
    const { tenant, admin } = await business(0);
    const digits = nextPhone();
    const spaced = `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
    const made = await createLead(admin, {
      name: 'Typed',
      phone: spaced,
      email: '  Mixed.Case@Rel.Example ',
    });
    expect(made.status).toBe(201);
    expect(dataOf<{ phoneE164: string; email: string }>(made)).toMatchObject({
      phoneE164: `+91${digits}`,
      email: 'mixed.case@rel.example',
    });
    // Different spelling, same contact: the API refuses it ...
    const again = await createLead(admin, {
      name: 'Again',
      phone: `${digits.slice(0, 5)}-${digits.slice(5)}`,
    });
    expect(errorOf(again).code).toBe('DUPLICATE_LEAD');
    // ... an edit to another lead refuses it ...
    const other = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Other', phone: nextPhone() }),
    );
    const edit = await request(app)
      .patch(`/api/v1/leads/${other.id}`)
      .set(admin.headers)
      .send({ email: 'MIXED.CASE@rel.example' });
    expect(errorOf(edit).code).toBe('DUPLICATE_LEAD');
    // ... and an import finds it by either value.
    const csv = `Name,Phone,Email\nBy phone,(${digits.slice(0, 5)}) ${digits.slice(5)},\nBy email,,MIXED.case@REL.example`;
    const done = await importCsv(admin, tenant, csv, 'skip');
    expect(done.counts).toMatchObject({ created: 0, duplicates: 2, failed: 0 });
    expect(await leadsOf(tenant)).toHaveLength(2);
  }, 30_000);

  it('an import batch that meets a lead created meanwhile treats it as a duplicate', async () => {
    const { tenant, admin } = await business(0);
    const racing = nextPhone();
    const original = Lead.insertMany.bind(Lead) as (...args: unknown[]) => Promise<unknown>;
    let injected = false;
    // Someone adds the same number between the import's duplicate check and its insert.
    vi.spyOn(Lead as unknown as InsertMany, 'insertMany').mockImplementation((...args) => {
      if (!injected) {
        injected = true;
        return Lead.collection
          .insertOne({
            tenantId: tenant._id,
            name: 'Typed in by hand',
            phoneE164: `+91${racing}`,
            email: null,
            isDeleted: false,
          })
          .then(() => original(...args));
      }
      return original(...args);
    });

    const csv = `Name,Phone\nRacing Row,${racing}\nCalm Row,${nextPhone()}`;
    const done = await importCsv(admin, tenant, csv, 'skip');
    expect(injected).toBe(true);
    expect(done.counts).toMatchObject({ processed: 2, created: 1, duplicates: 1, failed: 0 });
    expect(await leadsOf(tenant, { phoneE164: `+91${racing}` })).toHaveLength(1);
    expect(await leadsOf(tenant)).toHaveLength(2);
    // Only the created lead got an "imported" entry: the rolled-back attempt left none.
    expect(await inTenant(tenant, () => Activity.countDocuments({ type: 'imported' }))).toBe(1);
  }, 30_000);
});

describe('round-robin under concurrency', () => {
  it('simultaneous auto-assigns never share a rotation position', async () => {
    const { tenant, admin, agents } = await business(3);
    const ids = await inTenant(tenant, () =>
      Lead.insertMany(
        Array.from({ length: 3 }, (_, i) => ({
          name: `Solo ${String(i)}`,
          phoneE164: `+91${nextPhone()}`,
        })),
      ),
    );
    // Three requests, one lead each, at the same moment: one lead per agent.
    const results = await Promise.all(ids.map((lead) => assign(admin, [lead.id], 'auto')));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    const owners = (await leadsOf(tenant)).map((l) => l.assignedTo?.toString());
    expect(owners.sort()).toEqual(agents.map((a) => a.id).sort());
  });

  it('respects lead caps when runs race', async () => {
    const { tenant, admin, agents } = await business(2);
    await inTenant(tenant, () =>
      User.updateMany({ _id: { $in: agents.map((a) => a.user._id) } }, { leadCap: 1 }),
    );
    const ids = await inTenant(tenant, () =>
      Lead.insertMany(
        Array.from({ length: 4 }, (_, i) => ({
          name: `Capped ${String(i)}`,
          phoneE164: `+91${nextPhone()}`,
        })),
      ),
    );
    await Promise.all(ids.map((lead) => assign(admin, [lead.id], 'auto')));
    for (const agent of agents) {
      expect(await leadsOf(tenant, { assignedTo: agent.user._id })).toHaveLength(1);
    }
    expect(await leadsOf(tenant, { assignedTo: null })).toHaveLength(2);
  });

  it('a failed run changes nothing: no lead moved, rotation not advanced', async () => {
    const { tenant, admin, agents } = await business(2);
    const ids = await inTenant(tenant, () =>
      Lead.insertMany([
        { name: 'Stays put', phoneE164: `+91${nextPhone()}` },
        { name: 'Also stays', phoneE164: `+91${nextPhone()}` },
      ]),
    );
    vi.spyOn(Activity, 'insertMany').mockRejectedValueOnce(new Error('history write failed'));
    const res = await assign(
      admin,
      ids.map((l) => l.id),
      'auto',
    );
    expect(res.status).toBe(500);
    expect(await leadsOf(tenant, { assignedTo: { $ne: null } })).toHaveLength(0);
    expect((await Tenant.findById(tenant._id).orFail()).rrPointer).toBeNull();
    // The next run starts with the first agent, as if the failed one never happened.
    vi.restoreAllMocks();
    await assign(admin, [at(ids, 0).id], 'auto').expect(200);
    const first = await inTenant(tenant, () => Lead.findById(at(ids, 0)._id).orFail());
    expect(first.assignedTo?.toString()).toBe(at(agents, 0).id);
  });

  it('manual assignment still ignores caps and availability (unchanged)', async () => {
    const { tenant, admin, agents } = await business(1);
    const agent = at(agents, 0);
    await inTenant(tenant, () =>
      User.updateOne({ _id: agent.user._id }, { leadCap: 0, availability: 'away' }),
    );
    const lead = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Direct', phone: nextPhone() }),
    );
    const res = await assign(admin, [lead.id], agent.id);
    expect(res.status).toBe(200);
    expect(dataOf<{ assigned: number }>(res).assigned).toBe(1);
  });
});

describe('writes that land together', () => {
  it('a status change whose history entry fails is rolled back', async () => {
    const { tenant, admin, agents } = await business(1);
    const lead = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Atomic', phone: nextPhone(), assignedTo: at(agents, 0).id }),
    );
    await inTenant(tenant, () =>
      FollowUp.create({
        leadId: lead.id,
        agentId: at(agents, 0).user._id,
        dueAt: new Date(Date.now() + 86_400_000),
        createdBy: admin.user._id,
      }),
    );
    await logCall(at(agents, 0), lead.id).expect(201);
    vi.spyOn(Activity, 'create').mockRejectedValueOnce(new Error('history write failed'));
    const res = await setStatus(admin, lead.id, { status: 'lost', lostReason: 'Price' });
    expect(res.status).toBe(500);
    const after = await inTenant(tenant, () => Lead.findById(lead.id).orFail());
    expect(after.status).toBe('contacted');
    expect(after.closedAt).toBeNull();
    // The follow-up it would have cancelled is still pending.
    expect(
      await inTenant(tenant, () => FollowUp.countDocuments({ leadId: lead.id, status: 'pending' })),
    ).toBe(1);
  });

  it('a manual reassignment whose history fails moves nothing', async () => {
    const { tenant, admin, agents } = await business(2);
    const lead = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Stay', phone: nextPhone(), assignedTo: at(agents, 0).id }),
    );
    vi.spyOn(Activity, 'insertMany').mockRejectedValueOnce(new Error('history write failed'));
    expect((await assign(admin, [lead.id], at(agents, 1).id)).status).toBe(500);
    const after = await inTenant(tenant, () => Lead.findById(lead.id).orFail());
    expect(after.assignedTo?.toString()).toBe(at(agents, 0).id);
  });

  it('a create whose history fails leaves no lead and no usage count', async () => {
    const { tenant, admin } = await business(0);
    vi.spyOn(Activity, 'create').mockRejectedValueOnce(new Error('history write failed'));
    expect((await createLead(admin, { name: 'Ghost', phone: nextPhone() })).status).toBe(500);
    expect(await leadsOf(tenant)).toHaveLength(0);
    expect((await Tenant.findById(tenant._id).orFail()).usage?.leads ?? 0).toBe(0);
  });
});

describe('attribution', () => {
  const summary = async (admin: TestUser) =>
    dataOf<ReportSummary>(
      await request(app).get('/api/v1/reports/summary').set(admin.headers).expect(200),
    );
  const rowOf = (report: ReportSummary, agent: TestUser) =>
    report.agents.find((r) => r.agentId === agent.id);

  it('keeps first contact and the win with the agents who did them after reassignment', async () => {
    const { tenant, admin, agents } = await business(3);
    const [first, closer, later] = agents as [TestUser, TestUser, TestUser];
    const lead = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Shared', phone: nextPhone(), assignedTo: first.id }),
    );
    await logCall(first, lead.id).expect(201);
    await assign(admin, [lead.id], closer.id).expect(200);
    await logCall(closer, lead.id).expect(201);
    await setStatus(closer, lead.id, { status: 'won', wonValue: 50_000 }).expect(200);
    // Handed on after the win (e.g. for after-sales): the credit stays put.
    await assign(admin, [lead.id], later.id).expect(200);

    const stored = await inTenant(tenant, () => Lead.findById(lead.id).orFail());
    expect(stored.firstContactBy?.toString()).toBe(first.id);
    expect(stored.closedBy?.toString()).toBe(closer.id);
    expect(stored.closedOwner?.toString()).toBe(closer.id);
    expect(stored.assignedTo?.toString()).toBe(later.id);

    const report = await summary(admin);
    expect(rowOf(report, first)).toMatchObject({ contacted: 1, won: 0 });
    expect(rowOf(report, closer)).toMatchObject({ contacted: 0, won: 1 });
    expect(rowOf(report, later)).toMatchObject({ contacted: 0, won: 0, assigned: 1 });

    const mine = async (agent: TestUser) =>
      dataOf<{ wonThisMonth: number }>(
        await request(app).get('/api/v1/reports/me').set(agent.headers).expect(200),
      ).wonThisMonth;
    expect(await mine(closer)).toBe(1);
    expect(await mine(later)).toBe(0);

    // Filtering the report by the closer still finds their win.
    const filtered = dataOf<ReportSummary>(
      await request(app)
        .get('/api/v1/reports/summary')
        .query({ agentId: closer.id })
        .set(admin.headers)
        .expect(200),
    );
    expect(filtered.totals.won).toBe(1);
  });

  it('credits the owner when an admin closes a lead, and clears it on reopen', async () => {
    const { tenant, admin, agents } = await business(1);
    const owner = at(agents, 0);
    const lead = dataOf<{ id: string }>(
      await createLead(admin, {
        name: 'Closed for them',
        phone: nextPhone(),
        assignedTo: owner.id,
      }),
    );
    await logCall(owner, lead.id).expect(201);
    await setStatus(admin, lead.id, { status: 'lost', lostReason: 'Price' }).expect(200);
    let stored = await inTenant(tenant, () => Lead.findById(lead.id).orFail());
    expect(stored.closedBy?.toString()).toBe(admin.id);
    expect(stored.closedOwner?.toString()).toBe(owner.id);
    expect(rowOf(await summary(admin), owner)).toMatchObject({ lost: 1 });

    await setStatus(admin, lead.id, { status: 'contacted' }).expect(200);
    stored = await inTenant(tenant, () => Lead.findById(lead.id).orFail());
    expect(stored.closedAt).toBeNull();
    expect(stored.closedBy).toBeNull();
    expect(stored.closedOwner).toBeNull();
    // Reopening is not a new first contact: that credit stays with the owner who made it.
    expect(stored.firstContactBy?.toString()).toBe(owner.id);
  });

  it('only the first of two simultaneous first contacts gets the credit', async () => {
    const { tenant, admin, agents } = await business(1);
    const lead = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Busy', phone: nextPhone(), assignedTo: at(agents, 0).id }),
    );
    await Promise.all([logCall(at(agents, 0), lead.id), logCall(admin, lead.id)]);
    const stored = await inTenant(tenant, () => Lead.findById(lead.id).orFail());
    const firstCall = await inTenant(tenant, () =>
      Activity.findOne({ leadId: lead.id, type: 'call' }).sort({ _id: 1 }).orFail(),
    );
    expect(stored.firstContactBy?.toString()).toBe(firstCall.actorId?.toString());
    // One automatic move to Contacted, not two.
    expect(
      await inTenant(tenant, () =>
        Activity.countDocuments({ leadId: lead.id, type: 'status_changed' }),
      ),
    ).toBe(1);
  });

  it('leads closed before attribution existed stay with their current owner', async () => {
    const { tenant, admin, agents } = await business(1);
    const owner = at(agents, 0);
    await inTenant(tenant, () =>
      Lead.create({
        name: 'Old win',
        phoneE164: `+91${nextPhone()}`,
        status: 'won',
        closedAt: new Date(),
        assignedTo: new Types.ObjectId(owner.id),
      }),
    );
    expect(rowOf(await summary(admin), owner)).toMatchObject({ won: 1 });
  });
});

/**
 * Holds an uncommitted write (another transaction) until `until()` is true, so a request that
 * writes the same document meets a real write conflict and its transaction is retried.
 */
function holdWrite(write: () => Promise<unknown>, until: () => boolean) {
  let markWritten!: () => void;
  const written = new Promise<void>((resolve) => {
    markWritten = resolve;
  });
  const done = inTransaction(async () => {
    await write();
    markWritten();
    await vi.waitFor(
      () => {
        expect(until()).toBe(true);
      },
      { timeout: 20_000, interval: 5 },
    );
  });
  return { written, done };
}

/** A driver error the transaction runner retries, as after a lost commit or a conflict. */
function transientError(): Error {
  return new mongoose.mongo.MongoServerError({
    message: 'simulated transient transaction error',
    code: 112,
    errorLabels: ['TransientTransactionError'],
  });
}

describe('retried transactions write everything again', () => {
  it('a lead edit that meets a real write conflict is stored once, with its history', async () => {
    const { tenant, admin } = await business(0);
    const lead = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Before', phone: nextPhone() }),
    );
    const writes = vi.spyOn(Lead, 'findOneAndUpdate');
    const held = holdWrite(
      () => inTenant(tenant, () => Lead.updateOne({ _id: lead.id }, { $set: { city: 'Held' } })),
      () => writes.mock.calls.length >= 2, // the edit's transaction ran again
    );
    await held.written;
    const res = await request(app)
      .patch(`/api/v1/leads/${lead.id}`)
      .set(admin.headers)
      .send({ name: 'After', source: 'Referral' });
    await held.done;

    expect(res.status).toBe(200);
    expect(writes.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(dataOf<{ name: string }>(res).name).toBe('After');
    // What the database holds: the edit and the other transaction's write, both.
    const stored = await inTenant(tenant, () => Lead.findById(lead.id).orFail().lean());
    expect(stored).toMatchObject({ name: 'After', source: 'Referral', city: 'Held' });
    const edits = await inTenant(tenant, () =>
      Activity.find({ leadId: lead.id, type: 'edited' }).lean(),
    );
    expect(edits).toHaveLength(1);
    expect(edits[0]?.payload).toMatchObject({ fields: ['name', 'source'] });
  }, 30_000);

  it('a lead edit retried after its lead write still stores the edit', async () => {
    // The case .save() got wrong: the first attempt's lead write succeeded, then the attempt
    // failed (here: a transient error on the history write) and the whole transaction ran
    // again. The retry must write the lead again, not assume it is already written.
    const { tenant, admin } = await business(0);
    const lead = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Before', phone: nextPhone() }),
    );
    vi.spyOn(Activity, 'create').mockRejectedValueOnce(transientError());
    const res = await request(app)
      .patch(`/api/v1/leads/${lead.id}`)
      .set(admin.headers)
      .send({ name: 'After' });
    expect(res.status).toBe(200);
    const stored = await inTenant(tenant, () => Lead.findById(lead.id).orFail().lean());
    expect(stored.name).toBe('After');
    expect(
      await inTenant(tenant, () => Activity.countDocuments({ leadId: lead.id, type: 'edited' })),
    ).toBe(1);
  });

  it('a deactivation retried after a real write conflict never hands leads back to that agent', async () => {
    const { tenant, admin, agents } = await business(2);
    const [leaving, staying] = [at(agents, 0), at(agents, 1)];
    const leadIds: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const made = await createLead(admin, {
        name: `Open ${String(i)}`,
        phone: nextPhone(),
        assignedTo: leaving.id,
      });
      leadIds.push(dataOf<{ id: string }>(made).id);
    }
    const revisionBefore = (await Tenant.findById(tenant._id).orFail()).rrRevision;
    const claims = vi.spyOn(Tenant, 'updateOne');
    // Another transaction holds the business's rotation, so the deactivation's round-robin
    // (after it has already deactivated the agent in its first attempt) conflicts and retries.
    const held = holdWrite(
      () => Tenant.updateOne({ _id: tenant._id }, { $inc: { rrRevision: 1 } }),
      () => claims.mock.calls.length >= 3, // the holder's write + at least two deactivation attempts
    );
    await held.written;
    const res = await request(app)
      .post(`/api/v1/team/${leaving.id}/deactivate`)
      .set(admin.headers)
      .send({ handover: 'redistribute' });
    await held.done;

    expect(res.status).toBe(200);
    expect(claims.mock.calls.length).toBeGreaterThanOrEqual(3);
    // What the database holds.
    const user = await inTenant(tenant, () => User.findById(leaving.user._id).orFail().lean());
    expect(user).toMatchObject({ status: 'deactivated', availability: 'away' });
    const leads = await leadsOf(tenant, { _id: { $in: leadIds } });
    expect(leads.map((l) => l.assignedTo?.toString())).toEqual(leadIds.map(() => staying.id));
    const moves = await inTenant(tenant, () =>
      Activity.find({ leadId: { $in: leadIds }, type: 'reassigned' }).lean(),
    );
    expect(moves).toHaveLength(4);
    expect(moves.every((m) => (m.payload as { to?: unknown }).to?.toString() === staying.id)).toBe(
      true,
    );
    // The holder's increment and the deactivation's two (its team lock, then the round-robin's),
    // nothing from the aborted attempts.
    expect((await Tenant.findById(tenant._id).orFail()).rrRevision).toBe(revisionBefore + 3);
  }, 30_000);
});

describe('first-contact credit', () => {
  const report = async (admin: TestUser) =>
    dataOf<ReportSummary>(
      await request(app).get('/api/v1/reports/summary').set(admin.headers).expect(200),
    );
  const contactedOf = (r: ReportSummary, agentId: string | null) =>
    r.agents.find((row) => row.agentId === agentId)?.contacted;

  it("an agent's own contact counts for them", async () => {
    const { tenant, admin, agents } = await business(1);
    const agent = at(agents, 0);
    const lead = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Own', phone: nextPhone(), assignedTo: agent.id }),
    );
    await logCall(agent, lead.id).expect(201);
    const stored = await inTenant(tenant, () => Lead.findById(lead.id).orFail());
    expect(stored.firstContactBy?.toString()).toBe(agent.id);
    expect(stored.firstContactOwner?.toString()).toBe(agent.id);
    expect(contactedOf(await report(admin), agent.id)).toBe(1);
  });

  it("an admin's contact counts for the agent who owns the lead; the admin stays on record", async () => {
    const { tenant, admin, agents } = await business(1);
    const agent = at(agents, 0);
    const lead = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Covered', phone: nextPhone(), assignedTo: agent.id }),
    );
    await logCall(admin, lead.id).expect(201);
    const stored = await inTenant(tenant, () => Lead.findById(lead.id).orFail());
    expect(stored.firstContactBy?.toString()).toBe(admin.id);
    expect(stored.firstContactOwner?.toString()).toBe(agent.id);
    const call = await inTenant(tenant, () =>
      Activity.findOne({ leadId: lead.id, type: 'call' }).orFail(),
    );
    expect(call.actorId?.toString()).toBe(admin.id);
    const r = await report(admin);
    expect(contactedOf(r, agent.id)).toBe(1);
    expect(r.agents.some((row) => row.agentId === admin.id)).toBe(false);
  });

  it('a contact on a lead nobody owns counts for Unassigned', async () => {
    const { tenant, admin, agents } = await business(1);
    const lead = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Nobody', phone: nextPhone() }),
    );
    await logCall(admin, lead.id).expect(201);
    const stored = await inTenant(tenant, () => Lead.findById(lead.id).orFail().lean());
    expect(stored.firstContactOwner).toBeNull();
    const r = await report(admin);
    expect(contactedOf(r, null)).toBe(1);
    expect(contactedOf(r, at(agents, 0).id)).toBe(0);
  });

  it('the credit stays with the owner at first contact after the lead moves', async () => {
    const { tenant, admin, agents } = await business(2);
    const [first, next] = [at(agents, 0), at(agents, 1)];
    const lead = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Moves', phone: nextPhone(), assignedTo: first.id }),
    );
    await logCall(admin, lead.id).expect(201);
    await assign(admin, [lead.id], next.id).expect(200);
    await logCall(next, lead.id).expect(201);
    const stored = await inTenant(tenant, () => Lead.findById(lead.id).orFail());
    expect(stored.firstContactOwner?.toString()).toBe(first.id);
    const r = await report(admin);
    expect(contactedOf(r, first.id)).toBe(1);
    expect(contactedOf(r, next.id)).toBe(0);
  });

  it('leads first contacted before this existed still count for their current owner', async () => {
    const { tenant, admin, agents } = await business(1);
    const owner = at(agents, 0);
    await inTenant(tenant, () =>
      Lead.create({
        name: 'Older',
        phoneE164: `+91${nextPhone()}`,
        status: 'contacted',
        firstContactAt: new Date(),
        assignedTo: new Types.ObjectId(owner.id),
      }),
    );
    expect(contactedOf(await report(admin), owner.id)).toBe(1);
  });
});

describe('response time and SLA, recorded at the first contact', () => {
  /** Puts the lead's assignment at a known instant (as if assigned then). */
  const assignedAtTime = (tenant: TenantDocument, id: string, when: Date) =>
    inTenant(tenant, () => Lead.updateOne({ _id: id }, { $set: { assignedAt: when } }));

  it("records the owner's working-time response and SLA from the assignment in force", async () => {
    const { tenant, admin, agents } = await business(1);
    const agent = at(agents, 0);
    const lead = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Timed', phone: nextPhone(), assignedTo: agent.id }),
    );
    const assignedAt = new Date(Date.now() - 3 * 86_400_000);
    await assignedAtTime(tenant, lead.id, assignedAt);
    await logCall(admin, lead.id).expect(201);

    const stored = await inTenant(tenant, () => Lead.findById(lead.id).orFail().lean());
    const rules = rulesOf((await Tenant.findById(tenant._id).orFail()).settings);
    const contactAt = stored.firstContactAt ?? new Date(0);
    expect(stored.firstContactBy?.toString()).toBe(admin.id);
    expect(stored.firstContactOwner?.toString()).toBe(agent.id);
    expect(stored.firstContactAssignedAt?.getTime()).toBe(assignedAt.getTime());
    expect(stored.firstContactResponseMs).toBe(
      workingMsBetween(assignedAt, contactAt, rules.workingHours, tenant.timezone),
    );
    const due = addWorkingHours(
      assignedAt,
      rules.firstContactHours,
      rules.workingHours,
      tenant.timezone,
    );
    expect(stored.firstContactSlaDueAt?.getTime()).toBe(due.getTime());
    expect(stored.firstContactSlaMet).toBe(contactAt <= due);
  });

  it('keeps the recorded values after a reassignment and a settings change', async () => {
    const { tenant, admin, agents } = await business(2);
    const [first, next] = [at(agents, 0), at(agents, 1)];
    const lead = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Kept', phone: nextPhone(), assignedTo: first.id }),
    );
    await logCall(first, lead.id).expect(201);
    const before = await inTenant(tenant, () => Lead.findById(lead.id).orFail().lean());
    await assign(admin, [lead.id], next.id).expect(200);
    await Tenant.updateOne({ _id: tenant._id }, { $set: { 'settings.firstContactHours': 1 } });
    const after = await inTenant(tenant, () => Lead.findById(lead.id).orFail().lean());
    expect(after.assignedTo?.toString()).toBe(next.id);
    for (const key of [
      'firstContactOwner',
      'firstContactAssignedAt',
      'firstContactResponseMs',
      'firstContactSlaDueAt',
      'firstContactSlaMet',
    ] as const) {
      expect(String(after[key])).toBe(String(before[key]));
    }
  });

  it('records no response time or SLA for a lead nobody owned', async () => {
    const { tenant, admin } = await business(0);
    const lead = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Pool', phone: nextPhone() }),
    );
    await logCall(admin, lead.id).expect(201);
    const stored = await inTenant(tenant, () => Lead.findById(lead.id).orFail().lean());
    expect(stored).toMatchObject({
      firstContactOwner: null,
      firstContactAssignedAt: null,
      firstContactResponseMs: null,
      firstContactSlaDueAt: null,
      firstContactSlaMet: null,
    });
  });

  it('credits the owner after a reassignment that races the first contact', async () => {
    const { tenant, admin, agents } = await business(2);
    const [first, next] = [at(agents, 0), at(agents, 1)];
    const lead = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Raced', phone: nextPhone(), assignedTo: first.id }),
    );
    const movedAt = new Date(Date.now() - 60_000);
    // The holder's write, then the contact's first write at least twice (it conflicts, retries).
    const writes = vi.spyOn(Lead, 'updateOne');
    const held = holdWrite(
      () =>
        inTenant(tenant, () =>
          Lead.updateOne(
            { _id: lead.id },
            { $set: { assignedTo: new Types.ObjectId(next.id), assignedAt: movedAt } },
          ),
        ),
      () => writes.mock.calls.length >= 3,
    );
    await held.written;
    const res = await logCall(admin, lead.id);
    await held.done;
    expect(res.status).toBe(201);
    const stored = await inTenant(tenant, () => Lead.findById(lead.id).orFail().lean());
    expect(stored.firstContactOwner?.toString()).toBe(next.id);
    expect(stored.firstContactAssignedAt?.getTime()).toBe(movedAt.getTime());
  }, 30_000);

  it('records when a lead first reached Qualified, and keeps it', async () => {
    const { tenant, admin, agents } = await business(1);
    const agent = at(agents, 0);
    const lead = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Climb', phone: nextPhone(), assignedTo: agent.id }),
    );
    await logCall(agent, lead.id).expect(201);
    await setStatus(agent, lead.id, { status: 'qualified' }).expect(200);
    const qualified = await inTenant(tenant, () => Lead.findById(lead.id).orFail().lean());
    expect(qualified.reachedQualifiedAt).toBeInstanceOf(Date);
    await setStatus(agent, lead.id, { status: 'lost', lostReason: 'Price' }).expect(200);
    const lost = await inTenant(tenant, () => Lead.findById(lead.id).orFail().lean());
    expect(lost.reachedQualifiedAt?.getTime()).toBe(qualified.reachedQualifiedAt?.getTime());
  });
});

describe('report drill-downs reproduce their numbers after a reassignment', () => {
  it('first contact, closing owner, actor and assignment workload', async () => {
    const { tenant, admin, agents } = await business(2);
    const [asha, ravi] = [at(agents, 0), at(agents, 1)];
    const moved = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Moves', phone: nextPhone(), assignedTo: asha.id }),
    );
    await createLead(admin, { name: 'Ravi own', phone: nextPhone(), assignedTo: ravi.id }).expect(
      201,
    );
    await logCall(asha, moved.id).expect(201);
    await assign(admin, [moved.id], ravi.id).expect(200);
    await setStatus(ravi, moved.id, { status: 'lost', lostReason: 'Price' }).expect(200);

    const day = dateKeyIn(tenant.timezone);
    const range = { from: day, to: day };
    const summary = async (agentId?: string) =>
      dataOf<ReportSummary>(
        await request(app)
          .get('/api/v1/reports/summary')
          .query({ ...range, ...(agentId ? { agentId } : {}) })
          .set(admin.headers)
          .expect(200),
      );
    const total = async (query: Record<string, string>) => {
      const res = await request(app)
        .get('/api/v1/leads')
        .query({ ...range, ...query })
        .set(admin.headers)
        .expect(200);
      return (res.body as { pagination: { total: number } }).pagination.total;
    };
    const rowOf = (r: ReportSummary, id: string) => r.agents.find((a) => a.agentId === id);

    const team = await summary();
    const ashaRow = rowOf(team, asha.id);
    const raviRow = rowOf(team, ravi.id);
    expect(ashaRow).toMatchObject({ assigned: 0, contacted: 1, lost: 0 });
    expect(raviRow).toMatchObject({ assigned: 2, contacted: 0, lost: 1 });
    // Each number's drill-down finds exactly its leads.
    expect(await total({ firstContactOwner: asha.id, reached: 'contacted' })).toBe(1);
    expect(await total({ firstContactOwner: ravi.id, reached: 'contacted' })).toBe(0);
    expect(await total({ closedOwner: ravi.id, status: 'lost', dateField: 'closedAt' })).toBe(1);
    expect(await total({ assignedTo: ravi.id })).toBe(raviRow?.assigned);
    // The Agent page shows the same numbers as the agent's row (D2).
    expect(rowOf(await summary(asha.id), asha.id)).toMatchObject({ contacted: 1, lost: 0 });
    expect(rowOf(await summary(ravi.id), ravi.id)).toMatchObject({ contacted: 0, lost: 1 });
    // Who actually made the contact, and the workload received (created-with-agent counts).
    expect(await total({ firstContactBy: asha.id, dateField: 'firstContactAt' })).toBe(1);
    expect(await total({ assignedInRange: asha.id })).toBe(1);
    expect(await total({ assignedInRange: ravi.id })).toBe(2);
  });

  it('agents cannot use the report filters to reach other leads', async () => {
    const { admin, agents } = await business(2);
    const [asha, ravi] = [at(agents, 0), at(agents, 1)];
    const lead = dataOf<{ id: string }>(
      await createLead(admin, { name: 'Ravi only', phone: nextPhone(), assignedTo: ravi.id }),
    );
    await logCall(ravi, lead.id).expect(201);
    const res = await request(app)
      .get('/api/v1/leads')
      .query({ firstContactOwner: ravi.id, assignedInRange: ravi.id })
      .set(asha.headers)
      .expect(200);
    expect((res.body as { pagination: { total: number } }).pagination.total).toBe(0);
  });
});

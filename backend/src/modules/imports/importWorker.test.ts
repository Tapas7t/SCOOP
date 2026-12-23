// The import queue: restarts, several workers, retries, and what happens to the file.
// Every worker here is one "server"; imports are queued directly, so only these workers run.
import request from 'supertest';
import { Types } from 'mongoose';
import { mkdirSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { runWithTenant } from '../../db/tenantContext.js';
import { dataOf, inTenant, makeMember, makeTenant, type TestUser } from '../../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp } from '../../test/testApp.js';
import { distributeLeads } from '../distribution/distribution.service.js';
import { Activity } from '../leads/activity.model.js';
import { Lead } from '../leads/lead.model.js';
import { Notification } from '../notifications/notification.model.js';
import { Tenant, type TenantDocument } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import { Import, ImportFileChunk, ImportRowIssue } from './import.model.js';
import { cleanUpImports } from './imports.service.js';
import { createImportWorker } from './importWorker.js';

const uploadDir = join(tmpdir(), `scoop-worker-test-${String(process.pid)}`);
const { app } = createTestApp({
  imports: { maxBytes: 10 * 1024 * 1024, maxRows: 50_000, uploadDir },
});

let counter = 0;
interface Business {
  tenant: TenantDocument;
  admin: TestUser;
  agents: TestUser[];
}
async function business(agentCount = 0): Promise<Business> {
  const n = String(++counter);
  const tenant = await makeTenant(`Queue ${n}`);
  const admin = await makeMember(tenant, `admin@q${n}.example`, 'admin');
  const agents = [];
  for (let i = 0; i < agentCount; i += 1) {
    agents.push(await makeMember(tenant, `agent${String(i)}@q${n}.example`, 'agent'));
  }
  return { tenant, admin, agents };
}

/** Uploads through the API, then queues it without waking the server's own worker. */
async function queue(
  { tenant, admin }: Business,
  csv: string,
  options: { mode?: 'none' | 'auto' | 'agent'; agentId?: Types.ObjectId; policy?: string } = {},
): Promise<string> {
  const up = await request(app)
    .post('/api/v1/imports')
    .set(admin.headers)
    .attach('file', Buffer.from(csv), 'leads.csv');
  expect(up.status, JSON.stringify(up.body)).toBe(201);
  const imp = dataOf<{ id: string; suggestedMapping: object }>(up);
  await inTenant(tenant, () =>
    Import.updateOne(
      { _id: imp.id },
      {
        $set: {
          status: 'queued',
          mapping: imp.suggestedMapping,
          phoneCountry: 'IN',
          duplicatePolicy: options.policy ?? 'skip',
          distribution: { mode: options.mode ?? 'none', agentId: options.agentId ?? null },
          confirmedBy: admin.user._id,
          confirmedAt: new Date(),
        },
      },
    ),
  );
  return imp.id;
}

const load = (b: Business, id: string) => inTenant(b.tenant, () => Import.findById(id).orFail());
const pieces = (id: string) =>
  ImportFileChunk.collection.countDocuments({ importId: new Types.ObjectId(id) });
const leadCount = (b: Business, filter: object = {}) =>
  inTenant(b.tenant, () => Lead.countDocuments(filter));

let nextPhone = 9_700_000_000;
const phone = () => String(++nextPhone);
const rowsOf = (n: number, name = 'Lead') =>
  Array.from({ length: n }, (_, i) => `${name} ${String(i)},${phone()}`);
const csvOf = (rows: string[]) => ['Name,Phone', ...rows].join('\n');

type InsertMany = Record<'insertMany', (...args: unknown[]) => Promise<unknown>>;
/** Runs `before` ahead of every Lead.insertMany (it may throw, or wait). */
function beforeInsert(before: (docs: { name: string }[], call: number) => Promise<void> | void) {
  const original = Lead.insertMany.bind(Lead) as (...args: unknown[]) => Promise<unknown>;
  let call = 0;
  return vi
    .spyOn(Lead as unknown as InsertMany, 'insertMany')
    .mockImplementation(async (...args) => {
      call += 1;
      await before(args[0] as { name: string }[], call);
      return original(...args);
    });
}

beforeAll(async () => {
  await startMemoryMongo();
}, 180_000);
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await stopMemoryMongo();
  rmSync(uploadDir, { recursive: true, force: true });
});

describe('restarts', () => {
  it('a shutdown hands the import back, and another server continues after the last batch', async () => {
    const b = await business();
    const rows = rowsOf(1_100);
    // Row 902 (second batch) repeats the phone of row 2 (first batch, before the restart).
    rows[900] = `Twin,${rows[0]?.split(',')[1] ?? ''}`;
    const id = await queue(b, csvOf(rows));

    const first = createImportWorker();
    beforeInsert((_docs, call) => {
      if (call === 1) void first.stop(); // the shutdown signal arrives during batch 1
    });
    await first.drain();
    const paused = await load(b, id);
    expect(paused.status).toBe('queued');
    expect(paused.counts).toMatchObject({ processed: 500, created: 500 });
    // Cleanup at that moment (an old import, hours later) leaves its file alone.
    await cleanUpImports(uploadDir, new Date(Date.now() + 23 * 3_600_000));
    expect(await pieces(id)).toBeGreaterThan(0);

    expect(await createImportWorker().drain()).toBe(1);
    const done = await load(b, id);
    expect(done.status).toBe('completed');
    expect(done.counts).toMatchObject({ processed: 1_100, created: 1_099, duplicates: 1 });
    expect(await leadCount(b)).toBe(1_099);
    const issue = await inTenant(b.tenant, () => ImportRowIssue.findOne({ importId: id }));
    expect(issue).toMatchObject({ row: 902, reason: 'Same phone as row 2 in this file' });
    expect(await pieces(id)).toBe(0);
    expect(done.startedAt?.getTime()).toBe(paused.startedAt?.getTime());
  }, 30_000);

  it('after a crash the lease runs out, and the old worker can no longer write', async () => {
    const b = await business(2);
    const id = await queue(b, csvOf(rowsOf(1_000)), { mode: 'auto' });

    // The first server hangs inside its second batch until long after its lease.
    let wake: () => void = () => undefined;
    const hanging = new Promise<void>((resolve) => (wake = resolve));
    let reached: () => void = () => undefined;
    const inSecondBatch = new Promise<void>((resolve) => (reached = resolve));
    beforeInsert(async (_docs, call) => {
      if (call !== 2) return;
      reached();
      await hanging;
    });
    // Long enough that preparing batch 2 on a busy machine doesn't use it up.
    const slow = createImportWorker({ leaseMs: 3_000 });
    const slowRun = slow.drain();
    await inSecondBatch;
    // Nobody may take it while the lease runs.
    const other = createImportWorker();
    expect(await other.drain()).toBe(0);
    await new Promise((r) => setTimeout(r, 3_100));
    expect(await other.drain()).toBe(1);
    expect(await load(b, id)).toMatchObject({ status: 'completed', claims: 2 });

    wake();
    await slowRun;
    const done = await load(b, id);
    expect(done.status).toBe('completed');
    expect(done.counts).toMatchObject({ processed: 1_000, created: 1_000, assigned: 1_000 });
    expect(await leadCount(b)).toBe(1_000);
    expect(await inTenant(b.tenant, () => Activity.countDocuments({ type: 'imported' }))).toBe(
      1_000,
    );
    expect(
      await inTenant(b.tenant, () => Notification.countDocuments({ type: 'import_finished' })),
    ).toBe(1);
    expect((await Tenant.findById(b.tenant._id).orFail()).usage?.leads).toBe(1_000);
  }, 30_000);
});

describe('several servers', () => {
  it('an old worker that wakes up while the new one is still importing writes nothing', async () => {
    const b = await business();
    const id = await queue(b, csvOf(rowsOf(1_500)));
    const gate = () => {
      let open: () => void = () => undefined;
      const passed = new Promise<void>((resolve) => (open = resolve));
      return { open, passed };
    };
    const [oldStuck, wakeOld, newStuck, wakeNew] = [gate(), gate(), gate(), gate()];
    // Inserts: 1 and 2 by the old worker, 3 (batch 2 again) and 4 (batch 3) by the new one.
    beforeInsert(async (_docs, call) => {
      if (call === 2) {
        oldStuck.open();
        await wakeOld.passed;
      } else if (call === 4) {
        newStuck.open();
        await wakeNew.passed;
      }
    });
    const oldRun = createImportWorker({ leaseMs: 300 }).drain();
    await oldStuck.passed;
    await new Promise((r) => setTimeout(r, 400));
    const newRun = createImportWorker().drain();
    await newStuck.passed;

    // Both believe they are importing now; the import is `processing` under the second claim.
    wakeOld.open();
    await oldRun;
    const during = await load(b, id);
    expect(during).toMatchObject({ status: 'processing', claims: 2 });
    expect(during.counts).toMatchObject({ processed: 1_000, created: 1_000, duplicates: 0 });

    wakeNew.open();
    await newRun;
    const done = await load(b, id);
    expect(done.status).toBe('completed');
    expect(done.counts).toMatchObject({ processed: 1_500, created: 1_500, duplicates: 0 });
    expect(await leadCount(b)).toBe(1_500);
    expect(await inTenant(b.tenant, () => ImportRowIssue.countDocuments({}))).toBe(0);
  }, 30_000);

  it('a worker that stalls between its claim check and its commit writes each batch once', async () => {
    const b = await business();
    const id = await queue(b, csvOf(rowsOf(1_500)));
    // Every saved batch waits past the lease before it commits, while others try to take over.
    // The lease must be longer than preparing 500 rows takes on a busy machine: otherwise the
    // servers take the import from each other before any batch is saved, and it rightly fails as
    // "too many unfinished runs" (which has its own test below).
    const LEASE_MS = 3_000;
    const update = Import.findOneAndUpdate.bind(Import) as (...args: unknown[]) => unknown;
    const spy = vi.spyOn(
      Import as unknown as Record<'findOneAndUpdate', (...args: unknown[]) => unknown>,
      'findOneAndUpdate',
    );
    spy.mockImplementation((...args) => {
      const query = update(...args);
      const isProgress = JSON.stringify(args[1]).includes('counts.processed');
      if (!isProgress) return query;
      return (async () => {
        const saved = await (query as Promise<unknown>);
        await new Promise((r) => setTimeout(r, LEASE_MS + 300));
        return saved;
      })();
    });
    const servers = Array.from({ length: 3 }, () => createImportWorker({ leaseMs: LEASE_MS }));
    let over = false;
    const polling = servers.map(async (w) => {
      while (!over) {
        await w.drain();
        await new Promise((r) => setTimeout(r, 5));
      }
    });
    try {
      await vi.waitFor(
        async () => {
          expect((await load(b, id)).status).toBe('completed');
        },
        { timeout: 40_000, interval: 50 },
      );
    } finally {
      over = true;
      await Promise.all(polling);
    }
    const done = await load(b, id);
    expect(done.claims).toBeGreaterThan(1); // it really was taken over
    expect(done.counts).toMatchObject({ processed: 1_500, created: 1_500, failed: 0 });
    expect(await leadCount(b)).toBe(1_500);
    expect(await inTenant(b.tenant, () => Activity.countDocuments({}))).toBe(1_500);
    expect(await inTenant(b.tenant, () => Notification.countDocuments({}))).toBe(1);
  }, 60_000);

  it('never process the same import twice', async () => {
    const b = await business();
    const ids = [];
    for (let i = 0; i < 6; i += 1) ids.push(await queue(b, csvOf(rowsOf(40))));
    // Six workers at once, some asked twice.
    const workers = Array.from({ length: 6 }, () => createImportWorker());
    const handled = await Promise.all(workers.map((w) => w.drain()));
    await Promise.all(workers.map((w) => w.drain()));
    expect(handled.reduce((a, n) => a + n, 0)).toBe(6);
    for (const id of ids) {
      expect(await load(b, id)).toMatchObject({
        status: 'completed',
        claims: 1,
        counts: { processed: 40, created: 40 },
      });
    }
    expect(await leadCount(b)).toBe(240);
  }, 30_000);

  it('imports at the same moment share agents fairly and never duplicate a lead', async () => {
    const b = await business(3);
    const capped = b.agents[2];
    if (!capped) throw new Error('no agent');
    await inTenant(b.tenant, () => User.updateOne({ _id: capped.user._id }, { leadCap: 50 }));
    // Two files with 100 people in common, and leads assigned by hand meanwhile.
    const shared = rowsOf(100, 'Shared');
    const files = [
      [...shared, ...rowsOf(350, 'One')],
      [...rowsOf(350, 'Two'), ...shared],
    ];
    const ids = [];
    for (const rows of files) ids.push(await queue(b, csvOf(rows), { mode: 'auto' }));
    const byHand = await inTenant(b.tenant, () =>
      Lead.create(
        rowsOf(10).map((r) => ({ name: 'Hand', phoneE164: `+91${r.split(',')[1] ?? ''}` })),
      ),
    );
    await Promise.all([
      createImportWorker().drain(),
      createImportWorker().drain(),
      ...byHand.map((lead) =>
        inTenant(b.tenant, () =>
          distributeLeads([{ _id: lead._id }], { actorId: null, reason: 'manual' }),
        ),
      ),
    ]);

    const [one, two] = await Promise.all(ids.map((id) => load(b, id)));
    expect([one?.status, two?.status]).toEqual(['completed', 'completed']);
    expect((one?.counts?.created ?? 0) + (two?.counts?.created ?? 0)).toBe(800);
    expect((one?.counts?.duplicates ?? 0) + (two?.counts?.duplicates ?? 0)).toBe(100);
    expect(await leadCount(b)).toBe(810);
    expect(await inTenant(b.tenant, () => Lead.distinct('phoneE164'))).toHaveLength(810);
    // Round-robin over everything, with the third agent stopped exactly at their cap.
    const perAgent = await Promise.all(
      b.agents.map((a) => leadCount(b, { assignedTo: a.user._id })),
    );
    expect(perAgent[2]).toBe(50);
    expect(perAgent.reduce((a, n) => a + n, 0)).toBe(810);
    // Each of the 12 runs may add at most one more to one agent than to the other.
    expect(Math.abs((perAgent[0] ?? 0) - (perAgent[1] ?? 0))).toBeLessThanOrEqual(12);
  }, 40_000);
});

describe('problems', () => {
  it('a batch that was saved although its answer got lost is not saved again', async () => {
    const b = await business();
    const id = await queue(b, csvOf(rowsOf(1_100)));
    const transaction = mongoose.connection.transaction.bind(mongoose.connection);
    let call = 0;
    vi.spyOn(mongoose.connection, 'transaction').mockImplementation(async (...args) => {
      const result = await transaction(...args);
      call += 1;
      if (call === 2) throw new Error('connection lost after the commit');
      return result;
    });
    await createImportWorker({ retryDelaysMs: [5] }).drain();
    await vi.waitFor(async () => {
      expect((await load(b, id)).status).toBe('completed');
    }, 10_000);
    expect(await load(b, id)).toMatchObject({
      claims: 2,
      counts: { processed: 1_100, created: 1_100 },
    });
    expect(await leadCount(b)).toBe(1_100);
  }, 20_000);

  it('tries again after a passing problem, without repeating leads', async () => {
    const b = await business();
    const id = await queue(b, csvOf(rowsOf(700)));
    beforeInsert((_docs, call) => {
      if (call === 2) throw new Error('connection lost');
    });
    // Time enough to see it waiting before the retry starts, also on a busy machine.
    const worker = createImportWorker({ retryDelaysMs: [1_500] });
    await worker.drain();
    const waiting = await load(b, id);
    expect(waiting.status).toBe('queued');
    expect(waiting.counts).toMatchObject({ processed: 500, created: 500 });
    await vi.waitFor(async () => {
      expect((await load(b, id)).status).toBe('completed');
    }, 10_000);
    expect(await leadCount(b)).toBe(700);
  }, 20_000);

  it('gives up after repeated failures: earlier batches stay, the admin is told', async () => {
    const b = await business();
    const id = await queue(b, csvOf(rowsOf(700)));
    beforeInsert((_docs, call) => {
      if (call > 1) throw new Error('secret: connection to db-host lost');
    });
    const worker = createImportWorker({ retryDelaysMs: [5, 5] });
    await worker.drain();
    await vi.waitFor(async () => {
      expect((await load(b, id)).status).toBe('failed');
    }, 10_000);
    const failed = await load(b, id);
    expect(failed.counts).toMatchObject({ processed: 500, created: 500 });
    expect(failed.error).toContain('Leads created so far were kept');
    expect(failed.error).not.toContain('secret');
    expect(await leadCount(b)).toBe(500);
    expect(await pieces(id)).toBe(0);
    const note = await inTenant(b.tenant, () => Notification.findOne({ importId: id }));
    expect(note?.title).toBe('Import stopped: leads.csv');
  }, 20_000);

  it('stops retrying an import that takes the server down each time', async () => {
    const b = await business();
    const id = await queue(b, csvOf(rowsOf(3)));
    // Five runs that ended without a word, each claim counted, nothing saved.
    await inTenant(b.tenant, () =>
      Import.updateOne(
        { _id: id },
        { $set: { status: 'processing', claims: 5, stalls: 5, leaseUntil: new Date(0) } },
      ),
    );
    await createImportWorker().drain();
    expect((await load(b, id)).status).toBe('failed');
    expect(await leadCount(b)).toBe(0);
  });

  it('reports a row the database refuses and imports the rest of its batch', async () => {
    const b = await business();
    const rows = rowsOf(60);
    rows[41] = `Poison,${phone()}`;
    const id = await queue(b, csvOf(rows));
    beforeInsert((docs) => {
      if (docs.some((d) => d.name === 'Poison')) throw new mongoose.Error.ValidationError();
    });
    await createImportWorker().drain();
    const done = await load(b, id);
    expect(done.status).toBe('completed');
    expect(done.counts).toMatchObject({ processed: 60, created: 59, failed: 1, errors: 1 });
    const issues = await inTenant(b.tenant, () => ImportRowIssue.find({ importId: id }));
    expect(issues.map((i) => [i.row, i.kind])).toEqual([[43, 'error']]);
    const report = await request(app)
      .get(`/api/v1/imports/${id}/errors.csv`)
      .set(b.admin.headers)
      .expect(200);
    expect(report.text).toContain("43,Failed,This row couldn't be saved");
  }, 20_000);

  it('never gives leads to an agent deactivated after the import was confirmed', async () => {
    const b = await business(1);
    const agent = b.agents[0];
    if (!agent) throw new Error('no agent');
    const id = await queue(b, csvOf(rowsOf(5)), { mode: 'agent', agentId: agent.user._id });
    await inTenant(b.tenant, () =>
      User.updateOne({ _id: agent.user._id }, { status: 'deactivated' }),
    );
    await createImportWorker().drain();
    expect((await load(b, id)).counts).toMatchObject({ created: 5, assigned: 0, unassigned: 5 });
    expect(await leadCount(b, { assignedTo: null, 'flags.needsAssignment': true })).toBe(5);
    const note = await inTenant(b.tenant, () =>
      Notification.findOne({ type: 'no_eligible_agent' }),
    );
    expect(note?.title).toBe('5 imported leads need an agent');
  });

  it('does not import into a suspended business, and leaves a purged one alone', async () => {
    const b = await business();
    const id = await queue(b, csvOf(rowsOf(3)));
    await Tenant.updateOne({ _id: b.tenant._id }, { status: 'suspended' });
    await createImportWorker().drain();
    expect(await load(b, id)).toMatchObject({ status: 'failed' });
    expect(await leadCount(b)).toBe(0);

    // The import disappears (demo reset, purge) while a batch is running: nothing is written.
    const gone = await business();
    const goneId = await queue(gone, csvOf(rowsOf(3)));
    beforeInsert(async () => {
      await Import.collection.deleteOne({ _id: new Types.ObjectId(goneId) });
    });
    await createImportWorker().drain();
    expect(await leadCount(gone)).toBe(0);
  });

  it('two rows updating one lead both count, and a second run changes nothing twice', async () => {
    const b = await business();
    const lead = await inTenant(b.tenant, () =>
      Lead.create({ name: 'Old', phoneE164: '+919811100001', email: 'one@q.example' }),
    );
    const csv = 'Phone,Email,Budget,Size\n98111 00001,,50L,\n,one@q.example,,2BHK';
    const id = await queue(b, csv, { policy: 'update' });
    await createImportWorker().drain();
    expect((await load(b, id)).counts).toMatchObject({ updated: 2, created: 0 });
    const after = await inTenant(b.tenant, () => Lead.findById(lead._id).orFail());
    expect(Object.fromEntries(after.extra)).toEqual({ Budget: '50L', Size: '2BHK' });
    expect(after.name).toBe('Old');
  });
});

describe('cleanup', () => {
  it('finds and deletes files through an index, without reading them', async () => {
    const files = ImportFileChunk.collection;
    const byImport = await files.find({ importId: new Types.ObjectId() }).explain();
    const old = await mongoose.connection.db?.command({
      explain: {
        distinct: files.collectionName,
        key: 'importId',
        query: { importId: { $lt: new Types.ObjectId() } },
      },
    });
    expect(JSON.stringify(byImport)).toContain('IXSCAN');
    expect(JSON.stringify(old)).toMatch(/DISTINCT_SCAN|PROJECTION_COVERED/);
    for (const plan of [byImport, old]) expect(JSON.stringify(plan)).not.toContain('COLLSCAN');
  });

  it('removes only files that no import needs', async () => {
    const b = await business();
    const waiting = await queue(b, csvOf(rowsOf(1)));
    const running = await queue(b, csvOf(rowsOf(1)));
    const abandoned = await queue(b, csvOf(rowsOf(1)));
    const set = (id: string, fields: object) =>
      Import.collection.updateOne({ _id: new Types.ObjectId(id) }, { $set: fields });
    await set(running, { status: 'processing', leaseUntil: new Date(Date.now() + 3e9) });
    await set(abandoned, { status: 'uploaded', createdAt: new Date(Date.now() - 25 * 3_600_000) });
    // An upload cut off before its import was created.
    const orphan = new Types.ObjectId();
    await runWithTenant({ tenantId: b.tenant.id, userId: null, role: 'system' }, () =>
      ImportFileChunk.create({ importId: orphan, seq: 0, data: Buffer.from('x') }),
    );
    // Files on this server's disk: one of ours from yesterday, one of now, one of someone else.
    mkdirSync(uploadDir, { recursive: true });
    const [old, fresh, foreign] = [`${'a'.repeat(32)}.csv`, `${'b'.repeat(32)}.csv`, 'other.csv'];
    for (const name of [old, fresh, foreign]) writeFileSync(join(uploadDir, name), 'x');
    const yesterday = new Date(Date.now() - 25 * 3_600_000);
    for (const name of [old, foreign]) utimesSync(join(uploadDir, name), yesterday, yesterday);

    await cleanUpImports(uploadDir);
    expect(await pieces(orphan.toString())).toBe(1); // too recent: its import may be on the way
    expect(readdirSync(uploadDir).sort()).toEqual([fresh, foreign]);
    await cleanUpImports(uploadDir, new Date(Date.now() + 2 * 3_600_000));
    expect(await pieces(orphan.toString())).toBe(0);
    expect(await pieces(waiting)).toBe(1);
    expect(await pieces(running)).toBe(1);
    expect(await pieces(abandoned)).toBe(0);
    expect((await load(b, abandoned)).status).toBe('expired');
  });

  it('ends imports of the version before, but not while such a server still works on them', async () => {
    const b = await business();
    const id = new Types.ObjectId();
    await Import.collection.insertOne({
      _id: id,
      tenantId: b.tenant._id,
      uploadedBy: b.admin.user._id,
      fileName: 'old.csv',
      fileSize: 1,
      status: 'processing',
      storedPath: join(uploadDir, 'gone.csv'),
      headers: ['Phone'],
      totalRows: 5,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await createImportWorker().drain();
    await cleanUpImports(uploadDir);
    expect((await load(b, id.toString())).status).toBe('processing');
    await cleanUpImports(uploadDir, new Date(Date.now() + 11 * 60_000));
    expect(await load(b, id.toString())).toMatchObject({ status: 'failed', storedPath: null });
  });
});

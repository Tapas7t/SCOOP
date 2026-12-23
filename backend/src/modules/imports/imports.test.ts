import { existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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
import { Notification } from '../notifications/notification.model.js';
import { Import, ImportFileChunk } from './import.model.js';
import type { TenantDocument } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';

const uploadDir = join(tmpdir(), `scoop-imports-test-${String(process.pid)}`);
const { app } = createTestApp({
  imports: { maxBytes: 2 * 1024 * 1024, maxRows: 20_000, uploadDir },
});

interface ImportView {
  id: string;
  status: string;
  headers: string[];
  preview: string[][];
  totalRows: number;
  counts: Record<string, number>;
  suggestedMapping: Record<string, string | null>;
  error: string | null;
}

let tenantA: TenantDocument;
let adminA: TestUser;
let agentsA: TestUser[];
let adminB: TestUser;
let counter = 0;

function upload(user: TestUser, csv: string | Buffer, name = 'leads.csv') {
  return request(app)
    .post('/api/v1/imports')
    .set(user.headers)
    .attach('file', Buffer.isBuffer(csv) ? csv : Buffer.from(csv, 'utf8'), name);
}

async function waitFor(user: TestUser, id: string, timeoutMs = 60_000): Promise<ImportView> {
  const start = Date.now();
  for (;;) {
    const res = await request(app).get(`/api/v1/imports/${id}`).set(user.headers);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const imp = dataOf<ImportView>(res);
    if (imp.status === 'completed' || imp.status === 'failed') return imp;
    if (Date.now() - start > timeoutMs) throw new Error(`import still ${imp.status}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** What is still stored of uploaded files: in MongoDB, and left on the server's disk. */
async function storedFiles(importId: string) {
  return {
    pieces: await ImportFileChunk.collection.countDocuments({
      importId: new Types.ObjectId(importId),
    }),
    onDisk: existsSync(uploadDir) ? readdirSync(uploadDir) : [],
  };
}

async function runImport(
  user: TestUser,
  csv: string,
  options: {
    mapping?: Record<string, string | null>;
    duplicatePolicy?: string;
    distribution?: string;
  } = {},
) {
  const up = await upload(user, csv);
  expect(up.status).toBe(201);
  const imp = dataOf<ImportView>(up);
  // The request's own copy is gone already; the import's copy waits in the database.
  expect(await storedFiles(imp.id)).toMatchObject({ onDisk: [] });
  expect((await storedFiles(imp.id)).pieces).toBeGreaterThan(0);
  const confirm = await request(app)
    .post(`/api/v1/imports/${imp.id}/confirm`)
    .set(user.headers)
    .send({
      mapping: options.mapping ?? imp.suggestedMapping,
      duplicatePolicy: options.duplicatePolicy ?? 'skip',
      distribution: options.distribution ?? 'none',
    });
  expect(confirm.status).toBe(202);
  const done = await waitFor(user, imp.id);
  // IMP-9: the uploaded file is deleted once processing ends.
  expect(await storedFiles(imp.id)).toEqual({ pieces: 0, onDisk: [] });
  expect(done.preview).toEqual([]);
  return done;
}

const CSV = [
  'Full Name,Mobile,Email,City,Source,Remarks,Budget',
  'Aarav Sharma,98765 43210,AARAV@Example.com,Pune,Facebook,Wants 2BHK,50L',
  'Diya Patel,+91 91234 56789,,Mumbai,Website,,',
  'Kabir Reddy,,kabir@example.com,Delhi,Referral,,1Cr',
  '=HYPERLINK("http://evil"),98111 22233,,,,,',
].join('\r\n');

beforeAll(async () => {
  await startMemoryMongo();
  tenantA = await makeTenant('Import A');
  const tenantB = await makeTenant('Import B');
  adminA = await makeMember(tenantA, 'admin@ia.example', 'admin');
  agentsA = [
    await makeMember(tenantA, 'one@ia.example', 'agent'),
    await makeMember(tenantA, 'two@ia.example', 'agent'),
  ];
  adminB = await makeMember(tenantB, 'admin@ib.example', 'admin');
}, 180_000);

afterAll(async () => {
  await stopMemoryMongo();
});

describe('POST /imports (upload)', () => {
  it('returns headers, a 20-row preview and a suggested mapping', async () => {
    const res = await upload(adminA, CSV);
    expect(res.status).toBe(201);
    const imp = dataOf<ImportView>(res);
    expect(imp).toMatchObject({ status: 'uploaded', totalRows: 4 });
    expect(imp.headers).toEqual([
      'Full Name',
      'Mobile',
      'Email',
      'City',
      'Source',
      'Remarks',
      'Budget',
    ]);
    expect(imp.preview[0]?.[0]).toBe('Aarav Sharma');
    expect(imp.suggestedMapping).toEqual({
      name: 'Full Name',
      phone: 'Mobile',
      email: 'Email',
      city: 'City',
      source: 'Source',
      notes: 'Remarks',
      firstName: null,
      lastName: null,
    });
    expect(JSON.stringify(res.body)).not.toContain(uploadDir);
  });

  it('refuses Excel files with the Save-As-CSV hint, also when renamed', async () => {
    for (const name of ['leads.xlsx', 'leads.xls']) {
      const res = await upload(adminA, 'whatever', name);
      expect(res.status).toBe(400);
      expect(errorOf(res).code).toBe('IMPORT_INVALID_FILE');
      expect((res.body as { error: { message: string } }).error.message).toContain(
        'File → Save As → CSV (UTF-8)',
      );
    }
    const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(100)]);
    const renamed = await upload(adminA, zip, 'sneaky.csv');
    expect(renamed.status).toBe(400);
    expect(errorOf(renamed).code).toBe('IMPORT_INVALID_FILE');
  });

  it('refuses other types, empty files and files over the size limit', async () => {
    expect(errorOf(await upload(adminA, 'a,b', 'leads.txt')).code).toBe('IMPORT_INVALID_FILE');
    expect(errorOf(await upload(adminA, 'Name,Phone\r\n', 'empty.csv')).code).toBe(
      'IMPORT_INVALID_FILE',
    );
    const big = `Name,Phone\r\n${'x'.repeat(3 * 1024 * 1024)}`;
    const res = await upload(adminA, big);
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe('IMPORT_INVALID_FILE');
    const noFile = await request(app).post('/api/v1/imports').set(adminA.headers);
    expect(errorOf(noFile).code).toBe('IMPORT_INVALID_FILE');
  });

  it('is admin-only', async () => {
    const agent = agentsA[0];
    if (!agent) throw new Error('no agent');
    expect((await upload(agent, CSV)).status).toBe(403);
  });
});

describe('import processing', () => {
  it('creates leads (E.164, lowercase email, extra fields, notes) and deletes the file', async () => {
    const imp = await runImport(adminA, CSV, { distribution: agentsA[0]?.id ?? '' });
    expect(imp.status).toBe('completed');
    expect(imp.counts).toMatchObject({
      processed: 4,
      created: 4,
      failed: 0,
      duplicates: 0,
      assigned: 4,
    });

    const leads = await inTenant(tenantA, () => Lead.find({ importId: imp.id }).sort({ _id: 1 }));
    expect(leads[0]).toMatchObject({
      name: 'Aarav Sharma',
      phoneE164: '+919876543210',
      email: 'aarav@example.com',
      city: 'Pune',
      source: 'Facebook',
    });
    expect(Object.fromEntries(leads[0]?.extra ?? [])).toEqual({ Budget: '50L' });
    expect(leads[1]?.phoneE164).toBe('+919123456789');
    // Formula-looking cells are stored as plain text, never evaluated.
    expect(leads[3]?.name).toBe('=HYPERLINK("http://evil")');
    expect(leads.every((l) => l.assignedTo?.toString() === agentsA[0]?.id)).toBe(true);

    const notes = await inTenant(tenantA, () =>
      Activity.find({ leadId: leads[0]?._id }).sort({ _id: 1 }),
    );
    expect(notes.map((a) => a.type)).toEqual(['imported', 'note', 'assigned']);
    // The Notes column becomes the lead's latest note, shown in the admin Leads list.
    const noted = leads.find((l) => l.lastNote !== null);
    expect(noted?.lastNote?.by?.toString()).toBe(adminA.id);
    expect(noted?.lastNote?.text.length).toBeGreaterThan(0);
    const done = await inTenant(tenantA, () =>
      Notification.find({ userId: adminA.user._id, type: 'import_finished' }),
    );
    expect(done.length).toBeGreaterThan(0);
  });

  it('is never "completed" without its notification (audit L2)', async () => {
    // A normal run. While the notification is being written, the import (as anyone else would
    // read it, outside the transaction) must not already say "completed".
    const insertMany = Notification.insertMany.bind(Notification);
    const statusWhileNotifying: string[] = [];
    const watching = vi.spyOn(Notification, 'insertMany').mockImplementation((async (
      ...args: unknown[]
    ) => {
      const docs = args[0] as { importId?: unknown }[];
      const importId = docs[0]?.importId;
      if (importId) {
        const row = await Import.collection.findOne({ _id: importId });
        statusWhileNotifying.push(String(row?.status));
      }
      return (insertMany as (...a: unknown[]) => Promise<unknown>)(...args);
    }) as never);
    const ok = await runImport(adminA, 'Name,Phone\nNotified One,98200 70001\n');
    watching.mockRestore();
    expect(ok.status).toBe('completed');
    expect(statusWhileNotifying.length).toBeGreaterThan(0);
    expect(statusWhileNotifying).not.toContain('completed');
    const note = await inTenant(tenantA, () =>
      Notification.findOne({ importId: ok.id, type: 'import_finished' }),
    );
    expect(note?.userId.toString()).toBe(adminA.id);

    // The notification can't be written: the import doesn't claim to be completed. It is tried
    // again a little later, and then ends once, without importing anything twice.
    const failing = vi
      .spyOn(Notification, 'insertMany')
      .mockRejectedValueOnce(new Error('simulated notification failure'));
    try {
      const retried = await runImport(adminA, 'Name,Phone\nNotified Two,98200 70002\n');
      expect(failing.mock.calls.length).toBeGreaterThan(1);
      expect(retried).toMatchObject({ status: 'completed', counts: { processed: 1, created: 1 } });
      const notes = await inTenant(tenantA, () =>
        Notification.countDocuments({ importId: retried.id }),
      );
      expect(notes).toBe(1);
      expect(
        await inTenant(tenantA, () => Lead.countDocuments({ phoneE164: '+919820070002' })),
      ).toBe(1);
    } finally {
      failing.mockRestore();
    }
  });

  it('reports invalid rows and in-file duplicates in errors.csv (formula cells escaped)', async () => {
    const csv = [
      'Name,Phone,Email',
      'Good One,98200 00001,',
      'No Contact,,',
      'Bad Phone,12345,',
      'Bad Email,,not-an-email',
      'Twin,98200 00001,',
      '"=cmd|\' /C calc\'!A0",98200 00002,',
    ].join('\n');
    const imp = await runImport(adminA, csv);
    expect(imp.counts).toMatchObject({ created: 2, failed: 3, duplicates: 1 });

    const report = await request(app)
      .get(`/api/v1/imports/${imp.id}/errors.csv`)
      .set(adminA.headers);
    expect(report.status).toBe(200);
    expect(report.headers['content-type']).toContain('text/csv');
    const lines = report.text
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(lines[0]).toBe('Row,Result,Reason,Name,Phone,Email');
    expect(lines.slice(1)).toEqual([
      '3,Invalid,Phone or email is required,No Contact,,',
      '4,Invalid,Invalid phone number,Bad Phone,12345,',
      '5,Invalid,Invalid email address,Bad Email,,not-an-email',
      '6,Skipped duplicate,Same phone as row 2 in this file,Twin,98200 00001,',
    ]);
  });

  it('skips or updates duplicates of existing leads, per the chosen policy', async () => {
    const tenant = await makeTenant(`Dupes ${String(++counter)}`);
    const admin = await makeMember(tenant, `admin${String(counter)}@dupes.example`, 'admin');
    const existing = await inTenant(tenant, () =>
      Lead.create({
        name: 'Old Name',
        phoneE164: '+919830000001',
        email: 'old@example.com',
        city: 'Pune',
      }),
    );
    const csv =
      'Name,Phone,Email,City\nNew Name,98300 00001,,Goa\nBy Email,,OLD@example.com,\nFresh,98300 00009,,';

    const skipped = await runImport(admin, csv, { duplicatePolicy: 'skip' });
    expect(skipped.counts).toMatchObject({ created: 1, duplicates: 2, updated: 0 });
    expect((await inTenant(tenant, () => Lead.findById(existing._id)))?.name).toBe('Old Name');

    const updated = await runImport(admin, csv, { duplicatePolicy: 'update' });
    // Rows 2 and 3 both match the old lead (by phone, then by email); "Fresh" matches the lead
    // the first run created. Phone and email are never overwritten.
    expect(updated.counts).toMatchObject({ created: 0, updated: 3, duplicates: 0 });
    const after = await inTenant(tenant, () => Lead.findById(existing._id));
    expect(after).toMatchObject({
      name: 'By Email',
      city: 'Goa',
      phoneE164: '+919830000001',
      email: 'old@example.com',
    });
  });

  it("keeps an existing lead's name when an updating row has no name (A2)", async () => {
    const tenant = await makeTenant(`Names ${String(++counter)}`);
    const admin = await makeMember(tenant, `admin${String(counter)}@names.example`, 'admin');
    const [byPhone, byEmail, renamed] = await inTenant(tenant, () =>
      Promise.all([
        Lead.create({ name: 'Meera Iyer', phoneE164: '+919850000001', city: 'Pune' }),
        Lead.create({ name: 'Rohan Das', email: 'rohan@names.example' }),
        Lead.create({ name: 'Old Name', phoneE164: '+919850000003' }),
      ]),
    );
    const nameOf = async (id: unknown) => (await inTenant(tenant, () => Lead.findById(id)))?.name;

    // No Name column at all: matched by phone, the city still updates, the name stays.
    const noColumn = await runImport(admin, 'Phone,City\n98500 00001,Goa', {
      duplicatePolicy: 'update',
    });
    expect(noColumn.counts).toMatchObject({ updated: 1, created: 0 });
    const meera = await inTenant(tenant, () => Lead.findById(byPhone._id));
    expect(meera).toMatchObject({ name: 'Meera Iyer', city: 'Goa' });

    // A Name column with a blank cell: matched by email, the name stays.
    const blank = await runImport(admin, 'Name,Email\n  ,ROHAN@names.example', {
      duplicatePolicy: 'update',
    });
    expect(blank.counts).toMatchObject({ updated: 1, created: 0 });
    expect(await nameOf(byEmail._id)).toBe('Rohan Das');
    // Nothing changed, so the history gets no empty "edited" entry.
    const edits = await inTenant(tenant, () =>
      Activity.countDocuments({ leadId: byEmail._id, type: 'edited' }),
    );
    expect(edits).toBe(0);

    // A real name still replaces the old one (unchanged behaviour).
    const named = await runImport(admin, 'Name,Phone\nAnita Rao,98500 00003', {
      duplicatePolicy: 'update',
    });
    expect(named.counts).toMatchObject({ updated: 1 });
    expect(await nameOf(renamed._id)).toBe('Anita Rao');
    const edited = await inTenant(tenant, () =>
      Activity.findOne({ leadId: renamed._id, type: 'edited' }),
    );
    expect(edited?.payload).toMatchObject({ fields: ['name'] });

    // Skip policy: still a duplicate, nothing touched.
    const skipped = await runImport(admin, 'Phone\n98500 00001', { duplicatePolicy: 'skip' });
    expect(skipped.counts).toMatchObject({ duplicates: 1, updated: 0, created: 0 });
    expect(await nameOf(byPhone._id)).toBe('Meera Iyer');
  }, 20_000);

  it('names a new nameless lead after its phone or email, and matches only its own business', async () => {
    const tenant = await makeTenant(`Nameless ${String(++counter)}`);
    const other = await makeTenant(`Nameless other ${String(counter)}`);
    const admin = await makeMember(tenant, `admin${String(counter)}@nameless.example`, 'admin');
    // The same phone in another business is not a duplicate here.
    await inTenant(other, () => Lead.create({ name: 'Elsewhere', phoneE164: '+919860000001' }));

    const imp = await runImport(admin, 'Name,Phone,Email\n,98600 00001,\n,,new@nameless.example', {
      duplicatePolicy: 'update',
    });
    expect(imp.counts).toMatchObject({ created: 2, updated: 0, duplicates: 0 });
    const names = await inTenant(tenant, () =>
      Lead.find({ importId: imp.id }).sort({ _id: 1 }).select('name'),
    );
    expect(names.map((l) => l.name)).toEqual(['+919860000001', 'new@nameless.example']);
    const untouched = await inTenant(other, () => Lead.findOne({ phoneE164: '+919860000001' }));
    expect(untouched?.name).toBe('Elsewhere');
  });

  it('distributes round-robin on "auto", leaving leads unassigned + admins notified when nobody is free', async () => {
    const tenant = await makeTenant(`Auto ${String(++counter)}`);
    const admin = await makeMember(tenant, `admin${String(counter)}@auto.example`, 'admin');
    const one = await makeMember(tenant, `one${String(counter)}@auto.example`, 'agent');
    const two = await makeMember(tenant, `two${String(counter)}@auto.example`, 'agent');
    await inTenant(tenant, () => User.updateOne({ _id: two.user._id }, { leadCap: 1 }));
    const rows = Array.from({ length: 5 }, (_, i) => `Lead ${String(i)},98400 0000${String(i)}`);
    const imp = await runImport(admin, ['Name,Phone', ...rows].join('\n'), {
      distribution: 'auto',
    });
    expect(imp.counts).toMatchObject({ created: 5, assigned: 5, unassigned: 0 });
    const owners = await inTenant(tenant, () =>
      Lead.find({ importId: imp.id }).select('assignedTo'),
    );
    expect(owners.filter((l) => l.assignedTo?.equals(two.user._id))).toHaveLength(1);
    expect(owners.filter((l) => l.assignedTo?.equals(one.user._id))).toHaveLength(4);

    await inTenant(tenant, () => User.updateMany({ role: 'agent' }, { availability: 'away' }));
    const rows2 = Array.from({ length: 2 }, (_, i) => `Later ${String(i)},98500 0000${String(i)}`);
    const second = await runImport(admin, ['Name,Phone', ...rows2].join('\n'), {
      distribution: 'auto',
    });
    expect(second.counts).toMatchObject({ created: 2, assigned: 0, unassigned: 2 });
    const flagged = await inTenant(tenant, () =>
      Lead.find({ importId: second.id, 'flags.needsAssignment': true }),
    );
    expect(flagged).toHaveLength(2);
    // Admins are told just after the import reads "completed".
    await vi.waitFor(async () => {
      const notes = await inTenant(tenant, () => Notification.find({ type: 'no_eligible_agent' }));
      expect(notes).toHaveLength(1);
    });
  });

  it('validates the confirm body and refuses a second confirm', async () => {
    const imp = dataOf<ImportView>(await upload(adminA, CSV));
    const noContact = await request(app)
      .post(`/api/v1/imports/${imp.id}/confirm`)
      .set(adminA.headers)
      .send({ mapping: { name: 'Full Name' }, duplicatePolicy: 'skip', distribution: 'none' });
    expect(noContact.status).toBe(400);
    const unknown = await request(app)
      .post(`/api/v1/imports/${imp.id}/confirm`)
      .set(adminA.headers)
      .send({ mapping: { phone: 'Nope' }, duplicatePolicy: 'skip', distribution: 'none' });
    expect(errorOf(unknown).fields).toHaveProperty(['mapping.phone']);
    const ok = { mapping: imp.suggestedMapping, duplicatePolicy: 'skip', distribution: 'none' };
    expect(
      (await request(app).post(`/api/v1/imports/${imp.id}/confirm`).set(adminA.headers).send(ok))
        .status,
    ).toBe(202);
    expect(
      (await request(app).post(`/api/v1/imports/${imp.id}/confirm`).set(adminA.headers).send(ok))
        .status,
    ).toBe(409);
    await waitFor(adminA, imp.id);
  });

  it('returns 404 for another business on every import endpoint', async () => {
    const imp = dataOf<ImportView>(await upload(adminA, CSV));
    const base = `/api/v1/imports/${imp.id}`;
    expect((await request(app).get(base).set(adminB.headers)).status).toBe(404);
    expect((await request(app).get(`${base}/errors.csv`).set(adminB.headers)).status).toBe(404);
    const confirm = await request(app)
      .post(`${base}/confirm`)
      .set(adminB.headers)
      .send({ mapping: { phone: 'Mobile' }, duplicatePolicy: 'skip', distribution: 'none' });
    expect(confirm.status).toBe(404);
    const list = await request(app).get('/api/v1/imports').set(adminB.headers);
    expect(dataOf<ImportView[]>(list).map((i) => i.id)).not.toContain(imp.id);
  });

  it('imports a 10,000-row file in under 60 seconds', async () => {
    const tenant = await makeTenant(`Big ${String(++counter)}`);
    const admin = await makeMember(tenant, `admin${String(counter)}@big.example`, 'admin');
    for (let i = 0; i < 3; i += 1)
      await makeMember(tenant, `a${String(i)}x${String(counter)}@big.example`, 'agent');
    const rows = Array.from(
      { length: 10_000 },
      (_, i) =>
        `Lead ${String(i)},9${String(100_000_000 + i)},lead${String(i)}@big.example,Pune,Website`,
    );
    const csv = ['Name,Phone,Email,City,Source', ...rows].join('\n');
    const started = Date.now();
    const imp = await runImport(admin, csv, { distribution: 'auto' });
    const elapsed = Date.now() - started;
    expect(imp.status).toBe('completed');
    expect(imp.counts).toMatchObject({
      processed: 10_000,
      created: 10_000,
      assigned: 10_000,
      failed: 0,
    });
    expect(elapsed).toBeLessThan(60_000);
    expect(await inTenant(tenant, () => Lead.countDocuments({ importId: imp.id }))).toBe(10_000);
  }, 90_000);
});

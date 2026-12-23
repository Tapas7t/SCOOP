// Upload, mapping and the check before an import (POST /imports/:id/check), through the API.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
import { Lead } from '../leads/lead.model.js';
import type { TenantDocument } from '../tenants/tenant.model.js';
import { Import, ImportFileChunk } from './import.model.js';
import { importWorker } from './importWorker.js';

const { app } = createTestApp({
  imports: {
    maxBytes: 10 * 1024 * 1024,
    maxRows: 50_000,
    uploadDir: join(tmpdir(), `scoop-check-test-${String(process.pid)}`),
  },
});

interface CheckedRow {
  row: number;
  status: string;
  duplicateOf: string | null;
  reason: string | null;
  values: Record<string, string>;
}
interface Check {
  totalRows: number;
  counts: Record<string, number>;
  preview: CheckedRow[];
  problems: CheckedRow[];
  extraColumns: { kept: string[]; dropped: string[] };
}

let tenant: TenantDocument;
let admin: TestUser;
let agent: TestUser;
let otherTenant: TenantDocument;
let otherAdmin: TestUser;

const post = (user: TestUser, path: string, body: object) =>
  request(app).post(`/api/v1/imports${path}`).set(user.headers).send(body);
async function upload(csv: string, user = admin): Promise<string> {
  const res = await request(app)
    .post('/api/v1/imports')
    .set(user.headers)
    .attach('file', Buffer.from(csv), 'leads.csv');
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return dataOf<{ id: string }>(res).id;
}
async function check(csv: string, body: object): Promise<Check> {
  const res = await post(admin, `/${await upload(csv)}/check`, body);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return dataOf<Check>(res);
}

beforeAll(async () => {
  await startMemoryMongo();
  tenant = await makeTenant('Check A');
  otherTenant = await makeTenant('Check B');
  admin = await makeMember(tenant, 'admin@check-a.example', 'admin');
  agent = await makeMember(tenant, 'agent@check-a.example', 'agent');
  otherAdmin = await makeMember(otherTenant, 'admin@check-b.example', 'admin');
}, 180_000);
afterAll(async () => {
  await stopMemoryMongo();
});

describe('checking rows before an import', () => {
  it('sorts rows into valid, invalid and duplicate, by the stored form of phone and email', async () => {
    await inTenant(tenant, () =>
      Lead.create([
        { name: 'Known', phoneE164: '+919820000001', email: 'known@example.com' },
        { name: 'Deleted', phoneE164: '+919820000002', isDeleted: true },
      ]),
    );
    // Another business has this number: that is none of this one's concern.
    await inTenant(otherTenant, () =>
      Lead.create({ name: 'Elsewhere', phoneE164: '+919820000003' }),
    );
    const before = await inTenant(tenant, () => Lead.countDocuments());
    const csv = [
      'Tel,Mail,Who',
      '(98200) 00001,,By phone',
      ',KNOWN@Example.com ,By email',
      '98200 00002,,Deleted lead is free again',
      "'+91 98200-00003,,Other business",
      '9820000003,,Twin of row 5',
      '98200 00004,twin@example.com,Fresh',
      '98200 00005,TWIN@example.com,Twin by email',
      '12345,nope,Two problems',
      ',,No contact',
      '98200 00006 ext 5,,Extension',
    ].join('\n');
    const result = await check(csv, { mapping: { phone: 'Tel', email: 'Mail', name: 'Who' } });
    expect(result.preview.map((r) => [r.row, r.status, r.duplicateOf, r.reason])).toEqual([
      [2, 'duplicate', 'existing', 'Already a lead in Scoop (same phone)'],
      [3, 'duplicate', 'existing', 'Already a lead in Scoop (same email)'],
      [4, 'valid', null, null],
      [5, 'valid', null, null],
      [6, 'duplicate', 'file', 'Same phone as row 5 in this file'],
      [7, 'valid', null, null],
      [8, 'duplicate', 'file', 'Same email as row 7 in this file'],
      [9, 'invalid', null, 'Invalid phone number; Invalid email address'],
      [10, 'invalid', null, 'Phone or email is required'],
      [11, 'invalid', null, 'Invalid phone number'],
    ]);
    expect(result.counts).toEqual({
      valid: 3,
      invalid: 3,
      duplicatesInFile: 2,
      duplicatesExisting: 2,
    });
    expect(result.problems).toHaveLength(7);
    expect(result.preview[3]?.values).toMatchObject({ phone: '+919820000003' });
    expect(result.preview[7]?.values).toMatchObject({ phone: '12345', email: 'nope' });
    // Checking saves nothing.
    expect(await inTenant(tenant, () => Lead.countDocuments())).toBe(before);
  });

  it('reports values that are too long or in cells without a column, instead of cutting them', async () => {
    const long = (n: number) => 'x'.repeat(n);
    const csv = [
      'Name,Phone,City,Source,Notes,Budget',
      `${long(121)},98210 00001,,,,`,
      `ok,98210 00002,${long(101)},${long(61)},,`,
      `ok,98210 00003,,,${long(2001)},`,
      `ok,98210 00004,,,,${long(501)}`,
      'Rao, Asha,98210 00005,Pune,Web,,50L',
      `${long(120)},98210 00006,${long(100)},${long(60)},${long(2000)},${long(500)},,,`,
    ].join('\n');
    const mapping = {
      name: 'Name',
      phone: 'Phone',
      city: 'City',
      source: 'Source',
      notes: 'Notes',
    };
    const { preview } = await check(csv, { mapping });
    expect(preview.map((r) => r.reason)).toEqual([
      'Name is longer than 120 characters',
      'City is longer than 100 characters; Source is longer than 60 characters',
      'Notes is longer than 2,000 characters',
      '"Budget" is longer than 500 characters',
      expect.stringContaining('More cells than the header row'),
      null,
    ]);
    // Without the extra columns their length doesn't matter.
    const without = await check(csv, { mapping, keepExtra: false });
    expect(without.preview[3]?.status).toBe('valid');
  });

  it('shows 20 rows, lists problems from anywhere in the file, and says which columns stay out', async () => {
    const extras = Array.from({ length: 32 }, (_, i) => `X${String(i)}`);
    const rows = Array.from({ length: 700 }, (_, i) => `9830${String(100_000 + i)}`);
    rows[650] = 'bad';
    const result = await check([['Phone', ...extras].join(','), ...rows].join('\n'), {
      mapping: { phone: 'Phone' },
    });
    expect(result.preview).toHaveLength(20);
    expect(result.problems.map((r) => r.row)).toEqual([652]);
    expect(result.counts).toMatchObject({ valid: 699, invalid: 1 });
    expect(result.extraColumns.kept).toHaveLength(30);
    expect(result.extraColumns.dropped).toEqual(['X30', 'X31']);
  });

  it('refuses mappings that make no sense, for the check and for the import', async () => {
    const id = await upload('Name,First,Last,Phone\nA,B,C,98200 11111');
    const options = { duplicatePolicy: 'skip', distribution: 'none' };
    const cases: [object, string][] = [
      [{ phone: 'Nope' }, 'mapping.phone'],
      [{ phone: 'Phone', email: 'Phone' }, 'mapping'],
      [{ phone: 'Phone', name: 'Name', firstName: 'First' }, 'mapping.name'],
      [{ name: 'Name' }, 'mapping.phone'],
    ];
    for (const [mapping, field] of cases) {
      for (const path of ['check', 'confirm']) {
        const res = await post(admin, `/${id}/${path}`, { mapping, ...options });
        expect(res.status, JSON.stringify(mapping)).toBe(400);
        expect(errorOf(res).fields).toHaveProperty([field]);
      }
    }
    expect((await inTenant(tenant, () => Import.findById(id)))?.status).toBe('uploaded');
  });

  it('is for admins of that business only, and only before the import starts', async () => {
    const id = await upload('Phone\n98200 22222');
    const mapping = { phone: 'Phone' };
    expect((await post(agent, `/${id}/check`, { mapping })).status).toBe(403);
    expect((await post(otherAdmin, `/${id}/check`, { mapping })).status).toBe(404);
    expect((await request(app).post(`/api/v1/imports/${id}/check`).send({ mapping })).status).toBe(
      401,
    );
    for (const path of ['', `/${id}`, `/${id}/errors.csv`]) {
      expect((await request(app).get(`/api/v1/imports${path}`).set(agent.headers)).status).toBe(
        403,
      );
    }
    const body = { mapping, duplicatePolicy: 'skip', distribution: 'none' };
    // A double click: one import starts, the other request is refused.
    const answers = await Promise.all([1, 2, 3].map(() => post(admin, `/${id}/confirm`, body)));
    expect(answers.map((r) => r.status).sort()).toEqual([202, 409, 409]);
    expect((await post(admin, `/${id}/check`, { mapping })).status).toBe(409);
    await importWorker.drain();
    expect(await inTenant(tenant, () => Lead.countDocuments({ importId: id }))).toBe(1);
  });
});

describe('importing', () => {
  it('joins first and last name, and does what the check said', async () => {
    const csv = [
      'Surname,Given Name,Phone,Status',
      'Rao,Asha,98200 33331,won',
      ',Ravi,98200 33332,',
      ',,98200 33333,',
      'Dup,Dup,98200 33331,',
    ].join('\n');
    const id = await upload(csv);
    const mapping = { firstName: 'Given Name', lastName: 'Surname', phone: 'Phone' };
    const checked = dataOf<Check>(await post(admin, `/${id}/check`, { mapping }));
    expect(checked.counts).toMatchObject({ valid: 3, duplicatesInFile: 1 });
    await post(admin, `/${id}/confirm`, {
      mapping,
      duplicatePolicy: 'skip',
      distribution: 'none',
    }).expect(202);
    await importWorker.drain();
    const done = dataOf<{ status: string; counts: object }>(
      await request(app).get(`/api/v1/imports/${id}`).set(admin.headers),
    );
    expect(done).toMatchObject({
      status: 'completed',
      counts: { processed: 4, created: 3, duplicates: 1, failed: 0, errors: 0 },
    });
    // The queue's own fields stay on the server.
    for (const key of ['claims', 'leaseUntil', 'stalls', 'fileChunks', 'storedPath', 'tenantId']) {
      expect(done).not.toHaveProperty(key);
    }
    const leads = await inTenant(tenant, () => Lead.find({ importId: id }).sort({ _id: 1 }));
    expect(leads.map((l) => l.name)).toEqual(['Asha Rao', 'Ravi', '+919820033333']);
    // A status column doesn't skip the sales steps: new leads are New, the text is kept.
    expect(leads.map((l) => l.status)).toEqual(['new', 'new', 'new']);
    expect(leads[0]?.extra.get('Status')).toBe('won');
  });

  it('keeps every extra column, also when two headers look alike', async () => {
    const id = await upload('Phone,Café,Caf€\n98200 44444,one,two');
    await post(admin, `/${id}/confirm`, {
      mapping: { phone: 'Phone' },
      duplicatePolicy: 'skip',
      distribution: 'none',
    }).expect(202);
    await importWorker.drain();
    const lead = await inTenant(tenant, () => Lead.findOne({ importId: id }).orFail());
    expect([...lead.extra.values()].sort()).toEqual(['one', 'two']);
  });

  it('keeps at most three uploads waiting per business', async () => {
    const ids = [];
    for (let i = 0; i < 4; i += 1)
      ids.push(await upload(`Phone\n98200 5555${String(i)}`, otherAdmin));
    const imports = await inTenant(otherTenant, () => Import.find().sort({ _id: 1 }));
    expect(imports.map((i) => i.status)).toEqual(['expired', 'uploaded', 'uploaded', 'uploaded']);
    expect(await inTenant(otherTenant, () => ImportFileChunk.countDocuments())).toBe(3);
    const late = await post(otherAdmin, `/${ids[0] ?? ''}/confirm`, {
      mapping: { phone: 'Phone' },
      duplicatePolicy: 'skip',
      distribution: 'none',
    });
    expect(late.status).toBe(409);
  });

  it('refuses 50,001 rows and checks 50,000', async () => {
    const rows = (n: number) =>
      ['Phone', ...Array.from({ length: n }, (_, i) => `7${String(100_000_000 + i)}`)].join('\n');
    const tooMany = await request(app)
      .post('/api/v1/imports')
      .set(admin.headers)
      .attach('file', Buffer.from(rows(50_001)), 'leads.csv');
    expect(tooMany.status).toBe(400);
    expect((tooMany.body as { error: { message: string } }).error.message).toContain(
      'more than 50,000 rows',
    );
    const result = await check(rows(50_000), { mapping: { phone: 'Phone' } });
    expect(result.totalRows).toBe(50_000);
    const { valid, invalid, duplicatesInFile, duplicatesExisting } = result.counts;
    expect((valid ?? 0) + (invalid ?? 0)).toBe(50_000);
    expect([duplicatesInFile, duplicatesExisting]).toEqual([0, 0]);
  }, 60_000);
});

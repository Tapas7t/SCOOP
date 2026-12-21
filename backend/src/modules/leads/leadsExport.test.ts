import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditLog } from '../audit/auditLog.model.js';
import { inTenant, makeMember, makeTenant, type TestUser } from '../../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp } from '../../test/testApp.js';
import type { TenantDocument } from '../tenants/tenant.model.js';
import { Lead } from './lead.model.js';

const { app } = createTestApp();
let tenant: TenantDocument;
let admin: TestUser;
let agent: TestUser;
let adminB: TestUser;

/** Parses the CSV body (quoted cells, no embedded newlines in these fixtures). */
function rows(text: string): string[][] {
  return text
    .replace(/^\uFEFF/u, '')
    .trim()
    .split('\r\n')
    .map((line) =>
      [...line.matchAll(/("([^"]|"")*"|[^,]*)(,|$)/g)]
        .map((m) => m[1] ?? '')
        .slice(0, -1)
        .map((cell) => (cell.startsWith('"') ? cell.slice(1, -1).replace(/""/g, '"') : cell)),
    );
}

const exportCsv = (user: TestUser, query: Record<string, string> = {}) =>
  request(app)
    .get('/api/v1/leads/export')
    .query(query)
    .set(user.headers)
    .buffer(true)
    .parse((res, done) => {
      let body = '';
      res.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
      res.on('end', () => {
        done(null, body);
      });
    });

beforeAll(async () => {
  await startMemoryMongo();
  tenant = await makeTenant('Export Co');
  admin = await makeMember(tenant, 'admin@export.example', 'admin');
  agent = await makeMember(tenant, 'agent@export.example', 'agent');
  const other = await makeTenant('Export Other');
  adminB = await makeMember(other, 'admin@export-b.example', 'admin');
  await inTenant(tenant, () =>
    Lead.create([
      {
        name: '=HYPERLINK("http://evil.example","click")',
        phoneE164: '+919800000001',
        email: '@cmd@example.com',
        city: '-2+3',
        source: 'Website',
        assignedTo: agent.user._id,
      },
      {
        name: 'Meera, "VIP"',
        phoneE164: '+919800000002',
        status: 'won',
        wonValue: 1_234_500,
        source: 'Referral',
      },
      { name: 'Gone', phoneE164: '+919800000003', isDeleted: true },
    ]),
  );
  await inTenant(other, () =>
    Lead.create({ name: 'Other business lead', phoneE164: '+919800000009' }),
  );
}, 180_000);

afterAll(stopMemoryMongo);

describe('GET /leads/export (REP-6)', () => {
  it('streams the filtered leads as CSV with formula cells neutralised', async () => {
    const res = await exportCsv(admin, { sort: 'name' });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="scoop-leads-/);
    const table = rows(res.body as string);
    expect(table[0]?.slice(0, 3)).toEqual(['Name', 'Phone', 'Email']);
    expect(table).toHaveLength(3); // header + 2 (deleted and other-business leads excluded)
    const evil = table.find((r) => r[0]?.includes('HYPERLINK'));
    expect(evil?.[0]).toBe('\'=HYPERLINK("http://evil.example","click")');
    expect(evil?.[1]).toBe("'+919800000001");
    expect(evil?.[2]).toBe("'@cmd@example.com");
    expect(evil?.[3]).toBe("'-2+3");
    expect(evil?.[6]).toBe('agent');
    const vip = table.find((r) => r[0] === 'Meera, "VIP"');
    expect(vip?.[5]).toBe('won');
    expect(vip?.[8]).toBe('12345.00');
    expect((res.body as string).includes('Other business lead')).toBe(false);
  });

  it('applies the list filters', async () => {
    const res = await exportCsv(admin, { source: 'Referral' });
    expect(rows(res.body as string).map((r) => r[0])).toEqual(['Name', 'Meera, "VIP"']);
  });

  it('is audited with the filters and row count, not the contents', async () => {
    await exportCsv(admin, { status: 'won' });
    const entry = await inTenant(tenant, () =>
      AuditLog.findOne({ action: 'leads.export' }).sort({ _id: -1 }).orFail(),
    );
    expect(entry.actorId?.toString()).toBe(admin.id);
    expect(entry.meta).toMatchObject({ rows: 1, filters: { status: ['won'] } });
    expect(JSON.stringify(entry.meta)).not.toContain('9800000002');
  });

  it('never stores the search text in the audit log, only that a search was used (audit L1)', async () => {
    const searches: [string, string][] = [
      ['+919800000002', 'phone'],
      ['98000 00002', 'phone'],
      ['Meera@Example.com', 'email'],
      ['Meera', 'text'],
    ];
    for (const [search, kind] of searches) {
      const res = await exportCsv(admin, { search, source: 'Referral' });
      expect(res.status).toBe(200);
      const entry = await inTenant(tenant, () =>
        AuditLog.findOne({ action: 'leads.export' }).sort({ _id: -1 }).orFail(),
      );
      // The other filters are kept as they were; the search only as "used, of this kind".
      expect(entry.meta).toMatchObject({
        filters: { source: 'Referral', search: { used: true, kind } },
      });
      const stored = JSON.stringify(entry.meta).toLowerCase();
      expect(stored).not.toContain(search.toLowerCase());
      expect(stored).not.toContain('9800000002');
      expect(stored).not.toContain('meera');
    }
  });

  it('is for admins only, and only their own business', async () => {
    expect((await exportCsv(agent)).status).toBe(403);
    const other = await exportCsv(adminB);
    expect(rows(other.body as string).map((r) => r[0])).toEqual(['Name', 'Other business lead']);
  });

  it('allows 5 exports per hour per business', async () => {
    const limited = createTestApp({
      rateLimits: { apiPerMinute: 1_000, exportsPerHour: 5 },
    }).app;
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      statuses.push((await request(limited).get('/api/v1/leads/export').set(admin.headers)).status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    // Another business has its own allowance.
    expect((await request(limited).get('/api/v1/leads/export').set(adminB.headers)).status).toBe(
      200,
    );
  });
});

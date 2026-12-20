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
import type { TenantDocument } from '../tenants/tenant.model.js';
import type { ReportSummary } from './reports.service.js';

const { app } = createTestApp();
const HOUR = 3_600_000;
let n = 0;
const email = (p: string) => `${p}${String(++n)}@reports.example`;
let phone = 9_600_000_000;

interface Seed {
  createdAt: string;
  status?: 'new' | 'contacted' | 'qualified' | 'won' | 'lost';
  assignedTo?: TestUser | null;
  firstContactAt?: boolean;
  wonValue?: number;
  isDeleted?: boolean;
  /** When it was Won / Lost (closedAt); defaults to none. */
  closedAt?: string;
  /** Assigned at creation and first contacted this many ms later. */
  firstContactAfterMs?: number;
  source?: string;
  lostReason?: string;
  overdue?: boolean;
}

/** Inserts leads and back-dates createdAt (timestamps would overwrite it). */
async function seed(tenant: TenantDocument, rows: Seed[]) {
  const leads = await inTenant(tenant, () =>
    Lead.insertMany(
      rows.map((r) => ({
        name: `Lead ${String(++phone)}`,
        phoneE164: `+91${String(phone)}`,
        status: r.status ?? 'new',
        assignedTo: r.assignedTo?.user._id ?? null,
        firstContactAt: r.firstContactAt ? new Date() : null,
        wonValue: r.wonValue ?? null,
        isDeleted: r.isDeleted ?? false,
        source: r.source ?? null,
        lostReason: r.lostReason ?? null,
        flags: { overdue: r.overdue ?? false },
      })),
    ),
  );
  await Promise.all(
    leads.map((lead, i) => {
      const row = rows[i];
      if (!row) throw new Error('seed row missing');
      return Lead.collection.updateOne(
        { _id: lead._id, tenantId: tenant._id },
        {
          $set: {
            createdAt: new Date(row.createdAt),
            closedAt: row.closedAt ? new Date(row.closedAt) : null,
            ...(row.firstContactAfterMs === undefined
              ? {}
              : {
                  assignedAt: new Date(row.createdAt),
                  firstContactAt: new Date(Date.parse(row.createdAt) + row.firstContactAfterMs),
                  // As recorded at a first contact (working time; here the plain gap).
                  firstContactResponseMs: row.firstContactAfterMs,
                }),
          },
        },
      );
    }),
  );
  return leads;
}

const summary = (user: TestUser, query: Partial<Record<string, string>> = {}) =>
  request(app).get('/api/v1/reports/summary').query(query).set(user.headers);

let tenant: TenantDocument;
let admin: TestUser;
let asha: TestUser;
let bala: TestUser;
let chitra: TestUser;
let leads: Awaited<ReturnType<typeof seed>>;

beforeAll(async () => {
  await startMemoryMongo();
  tenant = await makeTenant('Reports Co');
  tenant.set('timezone', 'Asia/Kolkata');
  await tenant.save();
  admin = await makeMember(tenant, email('admin'), 'admin');
  // Names sort Asha, Bala, Chitra.
  asha = await makeMember(tenant, email('asha'), 'agent');
  bala = await makeMember(tenant, email('bala'), 'agent');
  chitra = await makeMember(tenant, email('chitra'), 'agent');

  leads = await seed(tenant, [
    // 0-3: Asha, inside 1–15 Dec 2026 (IST)
    {
      createdAt: '2026-11-30T18:30:00.000Z', // 1 Dec 00:00 IST: included
      assignedTo: asha,
      source: 'Website',
      overdue: true,
    },
    {
      createdAt: '2026-12-02T10:00:00.000Z',
      assignedTo: asha,
      status: 'contacted',
      firstContactAfterMs: HOUR,
      source: 'Website',
    },
    {
      createdAt: '2026-12-03T10:00:00.000Z',
      assignedTo: asha,
      status: 'won',
      firstContactAfterMs: 2 * HOUR,
      wonValue: 500_000,
      closedAt: '2026-12-10T10:00:00.000Z',
      source: 'Referral',
    },
    {
      createdAt: '2026-12-04T10:00:00.000Z',
      assignedTo: asha,
      status: 'lost',
      firstContactAfterMs: 4 * HOUR,
      closedAt: '2026-12-05T10:00:00.000Z',
      lostReason: 'Price',
    },
    // 4-5: Bala
    {
      createdAt: '2026-12-05T10:00:00.000Z',
      assignedTo: bala,
      status: 'qualified',
      firstContactAt: true,
    },
    // 15 Dec 23:59 IST; lost after the range, so not in "lost in the period".
    {
      createdAt: '2026-12-15T18:29:59.000Z',
      assignedTo: bala,
      status: 'lost',
      closedAt: '2026-12-16T05:00:00.000Z',
      lostReason: 'No response',
    },
    // 6: unassigned
    { createdAt: '2026-12-06T10:00:00.000Z' },
    // Created before the range (not in lead counts) but Won inside it (in Won / Won value).
    {
      createdAt: '2026-11-30T18:29:59.000Z',
      assignedTo: asha,
      status: 'won',
      wonValue: 900_000,
      closedAt: '2026-12-02T10:00:00.000Z',
    },
    // Excluded: after the range, deleted.
    { createdAt: '2026-12-15T18:30:00.000Z', assignedTo: bala },
    { createdAt: '2026-12-07T10:00:00.000Z', assignedTo: asha, isDeleted: true },
  ]);

  // Asha's lost lead had been Qualified before it was lost.
  await inTenant(tenant, () =>
    Activity.create({
      leadId: leads[3]?._id,
      type: 'status_changed',
      payload: { from: 'contacted', to: 'qualified' },
    }),
  );

  // Another business: its leads never count, and a forged activity pointing at Bala's lost
  // lead must not make it "qualified" (the $lookup has its own tenantId match).
  const other = await makeTenant('Other Co');
  const otherAgent = await makeMember(other, email('other'), 'agent');
  await seed(other, [
    { createdAt: '2026-12-05T10:00:00.000Z', assignedTo: otherAgent, status: 'won', wonValue: 1 },
  ]);
  await Activity.collection.insertOne({
    tenantId: other._id,
    leadId: leads[5]?._id,
    type: 'status_changed',
    payload: { from: 'new', to: 'qualified' },
    createdAt: new Date(),
  });
});

afterAll(stopMemoryMongo);

describe('GET /reports/summary', () => {
  it('reports totals, status counts, the funnel and the agent table for the range', async () => {
    const res = await summary(admin, { from: '2026-12-01', to: '2026-12-15' });
    expect(res.status).toBe(200);
    const data = dataOf<ReportSummary>(res);

    expect(data.range).toEqual({ from: '2026-12-01', to: '2026-12-15', timezone: 'Asia/Kolkata' });
    // Leads by creation date; Won / Lost / Won value by closing date.
    expect(data.totals).toEqual({
      leads: 7,
      open: 4,
      won: 2,
      lost: 1,
      wonValue: 1_400_000,
      conversion: 14.3,
    });
    expect(data.byStatus).toEqual({ new: 2, contacted: 1, qualified: 1, won: 1, lost: 2 });
    expect(data.funnel).toEqual([
      { stage: 'new', count: 7 },
      { stage: 'contacted', count: 4 },
      { stage: 'qualified', count: 3 },
      { stage: 'won', count: 1 },
    ]);
    expect(data.agents).toEqual([
      expect.objectContaining({
        agentId: asha.id,
        assigned: 4,
        contacted: 3,
        won: 2,
        lost: 1,
        conversion: 25,
        medianFirstContactMs: 2 * HOUR,
        overdue: 1,
      }),
      expect.objectContaining({
        agentId: bala.id,
        assigned: 2,
        contacted: 1,
        won: 0,
        lost: 0,
        conversion: 0,
        medianFirstContactMs: null,
        overdue: 0,
      }),
      expect.objectContaining({
        agentId: chitra.id,
        assigned: 0,
        contacted: 0,
        won: 0,
        lost: 0,
        conversion: null,
      }),
      {
        agentId: null,
        name: 'Unassigned',
        status: null,
        assigned: 1,
        contacted: 0,
        won: 0,
        lost: 0,
        conversion: 0,
        medianFirstContactMs: null,
        medianFirstContactNotMeasured: 0,
        overdue: 0,
      },
    ]);
    expect(data.bySource).toEqual([
      { source: null, leads: 4, won: 0 },
      { source: 'Website', leads: 2, won: 0 },
      { source: 'Referral', leads: 1, won: 1 },
    ]);
    expect(data.byLostReason).toEqual([{ reason: 'Price', count: 1 }]);
    expect(data.attention).toEqual({ overdue: 1, stale: 0, needsAssignment: 0 });
  });

  it('defaults to the last 30 days in the business time zone', async () => {
    const data = dataOf<ReportSummary>(await summary(admin));
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    expect(data.range.to).toBe(today);
    const days = (Date.parse(data.range.to) - Date.parse(data.range.from)) / 86_400_000;
    expect(days).toBe(29);
  });

  it('shows an empty business as zeros', async () => {
    const empty = await makeTenant('Empty Co');
    const owner = await makeMember(empty, email('empty'), 'admin');
    const data = dataOf<ReportSummary>(await summary(owner));
    expect(data.totals).toEqual({
      leads: 0,
      open: 0,
      won: 0,
      lost: 0,
      wonValue: 0,
      conversion: null,
    });
    expect(data.funnel.map((f) => f.count)).toEqual([0, 0, 0, 0]);
    expect(data.agents).toEqual([]);
  });

  it('validates the range', async () => {
    for (const query of [
      { from: '2026-12-10', to: '2026-12-01' },
      { from: '2026-02-30' },
      { to: '15/12/2026' },
      { from: '2024-01-01', to: '2026-01-01' },
    ]) {
      const res = await summary(admin, query);
      expect(res.status).toBe(400);
      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
    }
  });

  it('narrows every number to one agent (the Agent page)', async () => {
    const res = await summary(admin, { from: '2026-12-01', to: '2026-12-15', agentId: asha.id });
    expect(res.status).toBe(200);
    const data = dataOf<ReportSummary>(res);
    expect(data.totals).toEqual({
      leads: 4,
      open: 2,
      won: 2,
      lost: 1,
      wonValue: 1_400_000,
      conversion: 25,
    });
    expect(data.funnel.map((f) => f.count)).toEqual([4, 3, 2, 1]);
    expect(data.agents).toEqual([
      expect.objectContaining({ agentId: asha.id, assigned: 4, won: 2, conversion: 25 }),
    ]);
  });

  it('404s an agent of another business or an admin, 400s a bad id', async () => {
    const other = await makeTenant('Agent Filter Other');
    const stranger = await makeMember(other, email('stranger'), 'agent');
    for (const agentId of [stranger.id, admin.id]) {
      expect((await summary(admin, { agentId })).status).toBe(404);
    }
    expect((await summary(admin, { agentId: 'nope' })).status).toBe(400);
  });

  it('every number has a Leads-list drill-down that finds the same leads', async () => {
    const range = { from: '2026-12-01', to: '2026-12-15' };
    const count = async (query: Record<string, string>) => {
      const res = await request(app)
        .get('/api/v1/leads')
        .query({ ...range, limit: '100', ...query })
        .set(admin.headers);
      expect(res.status).toBe(200);
      return (res.body as { pagination: { total: number } }).pagination.total;
    };
    const data = dataOf<ReportSummary>(await summary(admin, range));
    const ashaRow = data.agents.find((a) => a.agentId === asha.id);

    expect(await count({})).toBe(data.totals.leads);
    expect(await count({ status: 'new,contacted,qualified' })).toBe(data.totals.open);
    const closed = { dateField: 'closedAt' };
    expect(await count({ status: 'won', ...closed })).toBe(data.totals.won);
    expect(await count({ status: 'lost', ...closed })).toBe(data.totals.lost);
    expect(await count({ source: 'Website' })).toBe(2);
    expect(await count({ source: '(none)' })).toBe(4);
    expect(await count({ status: 'lost', lostReason: 'Price', ...closed })).toBe(1);
    // Funnel stages: the forged activity from the other business must not count here either.
    expect(await count({ reached: 'contacted' })).toBe(data.funnel[1]?.count);
    expect(await count({ reached: 'qualified' })).toBe(data.funnel[2]?.count);
    expect(await count({ assignedTo: asha.id })).toBe(ashaRow?.assigned);
    // Each agent number drills down by its own attribution (reports/populations.ts).
    expect(await count({ firstContactOwner: asha.id, reached: 'contacted' })).toBe(
      ashaRow?.contacted,
    );
    expect(await count({ closedOwner: asha.id, status: 'won', ...closed })).toBe(ashaRow?.won);
    expect(await count({ assignedTo: 'unassigned' })).toBe(1);
  });

  it('is for admins only', async () => {
    const res = await summary(asha);
    expect(res.status).toBe(403);
    const anon = await request(app).get('/api/v1/reports/summary');
    expect(anon.status).toBe(401);
  });
});

describe('GET /reports/me (agent stats card, REP-5)', () => {
  it("counts today's calls, follow-ups due and this month's wins for the agent only", async () => {
    const { FollowUp } = await import('../followUps/followUp.model.js');
    const now = new Date();
    const [mine] = await seed(tenant, [
      {
        createdAt: now.toISOString(),
        assignedTo: chitra,
        status: 'won',
        wonValue: 250_000,
        closedAt: now.toISOString(),
      },
      {
        createdAt: now.toISOString(),
        assignedTo: bala,
        status: 'won',
        closedAt: now.toISOString(),
      },
    ]);
    await inTenant(tenant, () =>
      Promise.all([
        Activity.create({ leadId: mine?._id, actorId: chitra.user._id, type: 'call' }),
        Activity.create({ leadId: mine?._id, actorId: chitra.user._id, type: 'call' }),
        Activity.create({ leadId: mine?._id, actorId: chitra.user._id, type: 'note' }),
        Activity.create({ leadId: mine?._id, actorId: bala.user._id, type: 'call' }),
        FollowUp.create({
          leadId: mine?._id,
          agentId: chitra.user._id,
          dueAt: new Date(now.getTime() - 3_600_000),
        }),
      ]),
    );
    const res = await request(app).get('/api/v1/reports/me').set(chitra.headers);
    expect(res.status).toBe(200);
    expect(dataOf<unknown>(res)).toEqual({
      callsToday: 2,
      followUpsDue: 1,
      wonThisMonth: 1,
      wonValueThisMonth: 250_000,
    });
    // Admins use the summary instead.
    expect((await request(app).get('/api/v1/reports/me').set(admin.headers)).status).toBe(403);
  });
});

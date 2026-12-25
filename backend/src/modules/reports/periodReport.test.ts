import { Types } from 'mongoose';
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
import { ALLOWED_ORIGIN, createTestApp } from '../../test/testApp.js';
import { dateKeyIn } from '../../utils/timezone.js';
import { Lead } from '../leads/lead.model.js';
import { Tenant, type TenantDocument } from '../tenants/tenant.model.js';
import type {
  AgentDetailRow,
  PeriodDetail,
  PeriodsReport,
  TrendsReport,
} from './periodReport.service.js';

const { app } = createTestApp();
let n = 0;
const email = (p: string) => `${p}${String(++n)}@periods.example`;
let phone = 9_500_000_000;
const nextPhone = () => String(++phone);

async function business(agentCount: number, timezone?: string) {
  const tenant = await makeTenant(`Periods ${String(++n)}`);
  if (timezone) {
    await Tenant.updateOne({ _id: tenant._id }, { $set: { timezone } });
    tenant.timezone = timezone;
  }
  const admin = await makeMember(tenant, email('admin'), 'admin');
  const agents: TestUser[] = [];
  for (let i = 0; i < agentCount; i += 1) {
    agents.push(await makeMember(tenant, email('agent'), 'agent'));
  }
  return { tenant, admin, agents };
}

function at<T>(list: readonly T[], i: number): T {
  const item = list[i];
  if (item === undefined) throw new Error(`Expected an item at ${String(i)}`);
  return item;
}

async function createLead(admin: TestUser, body: Record<string, unknown>): Promise<string> {
  const res = await request(app)
    .post('/api/v1/leads')
    .set(admin.headers)
    .send({ name: 'Lead', phone: nextPhone(), ...body })
    .expect(201);
  return dataOf<{ id: string }>(res).id;
}

/** Moves a lead's creation (and closing) date into the past, as if it happened then. */
// The driver directly: Mongoose keeps createdAt immutable.
const backdate = (tenant: TenantDocument, id: string, set: Record<string, Date>) =>
  Lead.collection.updateOne({ _id: new Types.ObjectId(id), tenantId: tenant._id }, { $set: set });

const get = (user: TestUser, path: string, query: Record<string, string>) =>
  request(app).get(`/api/v1/reports/${path}`).query(query).set(user.headers);

const logCall = (user: TestUser, id: string) =>
  request(app)
    .post(`/api/v1/leads/${id}/activities`)
    .set(user.headers)
    .send({ type: 'call', outcome: 'no_answer' })
    .expect(201);

const setStatus = (user: TestUser, id: string, body: Record<string, unknown>) =>
  request(app).post(`/api/v1/leads/${id}/status`).set(user.headers).send(body).expect(200);

const assign = (admin: TestUser, leadIds: string[], agentId: string) =>
  request(app)
    .post('/api/v1/leads/assign')
    .set(admin.headers)
    .send({ leadIds, agentId })
    .expect(200);

/** Runs a drill-down query on the Leads list and returns how many leads it finds. */
async function drillTotal(admin: TestUser, query: Record<string, string> | undefined) {
  if (!query) throw new Error('missing drill-down');
  const res = await request(app).get('/api/v1/leads').query(query).set(admin.headers).expect(200);
  return (res.body as { pagination: { total: number } }).pagination.total;
}

const rowOf = (detail: PeriodDetail, id: string | null): AgentDetailRow => {
  const row = detail.agents.find((a) => a.agentId === id);
  if (!row) throw new Error(`no agent row for ${String(id)}`);
  return row;
};

/** Parses a report CSV: drops the byte-order mark, splits rows and simple cells. */
function parseCsv(text: string): string[][] {
  expect(text.startsWith('\uFEFF')).toBe(true);
  return text
    .slice(1)
    .split('\r\n')
    .filter((l) => l !== '')
    .map((l) => l.split(','));
}

beforeAll(startMemoryMongo);
afterAll(stopMemoryMongo);

describe('GET /reports/periods', () => {
  it('returns every period, zeros and nulls when nothing happened, and the context', async () => {
    const { admin } = await business(0, 'Asia/Kolkata');
    const data = dataOf<PeriodsReport>(
      await get(admin, 'periods', { granularity: 'month', from: '2025-01', to: '2025-03' }).expect(
        200,
      ),
    );
    expect(data.timezone).toBe('Asia/Kolkata');
    expect(data.boundaryNote).toMatch(/time zone/);
    expect(Date.parse(data.asOf)).not.toBeNaN();
    expect(data.periods.map((p) => p.period)).toEqual(['2025-01', '2025-02', '2025-03']);
    for (const p of [...data.periods, data.totals]) {
      expect(p.cohort).toEqual({
        leadsCreated: 0,
        contacted: 0,
        qualified: 0,
        wonNow: 0,
        conversion: null,
      });
      expect(p.firstContact.medianResponseMs).toBeNull();
      expect(p.firstContactSla.rate).toBeNull();
      expect(p.assignments.received).toBe(0);
    }
    expect(data.periods.every((p) => !p.partial)).toBe(true);
    expect(at(data.periods, 0).start).toBe('2024-12-31T18:30:00.000Z');
  });

  it('marks the current period as partial', async () => {
    const { tenant, admin } = await business(0);
    const month = dateKeyIn(tenant.timezone).slice(0, 7);
    const data = dataOf<PeriodsReport>(
      await get(admin, 'periods', { granularity: 'month', from: month, to: month }).expect(200),
    );
    expect(at(data.periods, 0).partial).toBe(true);
  });

  it('rejects bad formats, long ranges, future periods, agents and unknown agents', async () => {
    const { tenant, admin, agents } = await business(1);
    const bad = async (query: Record<string, string>) =>
      errorOf(await get(admin, 'periods', query).expect(400)).code;
    expect(await bad({ granularity: 'month', from: '2025-1', to: '2025-02' })).toBe(
      'VALIDATION_ERROR',
    );
    expect(await bad({ granularity: 'month', from: '2025-03', to: '2025-01' })).toBe(
      'VALIDATION_ERROR',
    );
    expect(await bad({ granularity: 'month', from: '2023-01', to: '2025-01' })).toBe(
      'VALIDATION_ERROR',
    );
    expect(await bad({ granularity: 'year', from: '2019', to: '2024' })).toBe('VALIDATION_ERROR');
    expect(await bad({ granularity: 'year', from: '2025-01', to: '2025-02' })).toBe(
      'VALIDATION_ERROR',
    );
    const nextYear = String(Number(dateKeyIn(tenant.timezone).slice(0, 4)) + 1);
    expect(await bad({ granularity: 'year', from: nextYear, to: nextYear })).toBe(
      'VALIDATION_ERROR',
    );
    await get(at(agents, 0), 'periods', { granularity: 'year', from: '2025', to: '2025' }).expect(
      403,
    );
    await get(admin, 'periods', {
      granularity: 'year',
      from: '2025',
      to: '2025',
      agentId: admin.id,
    }).expect(404);
  });

  it('puts leads in the calendar month of the business time zone (Kolkata)', async () => {
    const { tenant, admin } = await business(0, 'Asia/Kolkata');
    const lastOfOct = await createLead(admin, {});
    const firstOfNov = await createLead(admin, {});
    // 23:59 on 31 Oct and 00:00 on 1 Nov, India time.
    await backdate(tenant, lastOfOct, { createdAt: new Date('2025-10-31T18:29:59.999Z') });
    await backdate(tenant, firstOfNov, { createdAt: new Date('2025-10-31T18:30:00.000Z') });
    const data = dataOf<PeriodsReport>(
      await get(admin, 'periods', { granularity: 'month', from: '2025-10', to: '2025-11' }).expect(
        200,
      ),
    );
    expect(data.periods.map((p) => p.cohort.leadsCreated)).toEqual([1, 1]);
    expect(at(data.periods, 1).start).toBe('2025-10-31T18:30:00.000Z');
  });

  it('handles daylight saving time at the month boundary (New York)', async () => {
    const { tenant, admin } = await business(0, 'America/New_York');
    const lastOfOct = await createLead(admin, {});
    const firstOfNov = await createLead(admin, {});
    const afterDst = await createLead(admin, {});
    // Midnight on 1 Nov is 04:00 UTC (EDT); clocks fall back on 2 Nov (EST, UTC-5).
    await backdate(tenant, lastOfOct, { createdAt: new Date('2025-11-01T03:59:59.999Z') });
    await backdate(tenant, firstOfNov, { createdAt: new Date('2025-11-01T04:00:00.000Z') });
    await backdate(tenant, afterDst, { createdAt: new Date('2025-12-01T04:59:59.999Z') });
    const data = dataOf<PeriodsReport>(
      await get(admin, 'periods', { granularity: 'month', from: '2025-10', to: '2025-12' }).expect(
        200,
      ),
    );
    expect(data.periods.map((p) => p.cohort.leadsCreated)).toEqual([1, 2, 0]);
    expect(at(data.periods, 2).start).toBe('2025-12-01T05:00:00.000Z');
    expect(data.totals.cohort.leadsCreated).toBe(3);
  });

  it("never counts another business's leads", async () => {
    const mine = await business(0);
    const other = await business(0);
    await createLead(other.admin, {});
    const month = dateKeyIn(mine.tenant.timezone).slice(0, 7);
    const data = dataOf<PeriodsReport>(
      await get(mine.admin, 'periods', { granularity: 'month', from: month, to: month }).expect(
        200,
      ),
    );
    expect(data.totals.cohort.leadsCreated).toBe(0);
  });
});

describe('GET /reports/period-detail', () => {
  it('keeps first contact, SLA and workload with the right agent after a reassignment', async () => {
    const { tenant, admin, agents } = await business(2);
    const [asha, ravi] = [at(agents, 0), at(agents, 1)];
    const lead = await createLead(admin, { assignedTo: asha.id, source: 'Website' });
    await logCall(asha, lead);
    await assign(admin, [lead], ravi.id);
    await setStatus(ravi, lead, { status: 'won', wonValue: 250_000 });
    // Admin calls an unassigned lead: the admin made the contact; nobody owned it.
    const pooled = await createLead(admin, { source: 'website ' });
    await logCall(admin, pooled);

    const period = dateKeyIn(tenant.timezone).slice(0, 7);
    const detail = dataOf<PeriodDetail>(await get(admin, 'period-detail', { period }).expect(200));
    const a = rowOf(detail, asha.id);
    const r = rowOf(detail, ravi.id);
    expect(a.firstContact.owned).toBe(1);
    expect(a.contactWork.firstContactsMade).toBe(1);
    expect(a.firstContactSla.met + a.firstContactSla.missed).toBe(1);
    expect(a.firstContact.medianResponseMs).not.toBeNull();
    expect(a.outcomes.won).toBe(0);
    expect(a.assignments.received).toBe(1);
    expect(a.cohort.leadsCreated).toBe(0);
    expect(r.firstContact.owned).toBe(0);
    expect(r.outcomes.won).toBe(1);
    expect(r.assignments.received).toBe(1);
    expect(r.cohort.leadsCreated).toBe(1);

    const unassigned = rowOf(detail, null);
    expect(unassigned.firstContact.owned).toBe(1);
    expect(unassigned.firstContactSla.notApplicable).toBe(1);
    expect(unassigned.contactWork.firstContactsMade).toBe(0);
    const adminRow = detail.contributors.find((c) => c.userId === admin.id);
    expect(adminRow?.firstContactsMade).toBe(1);

    // Every number opens exactly its leads.
    expect(await drillTotal(admin, a.drill.firstContactsOwned)).toBe(1);
    expect(await drillTotal(admin, a.drill.firstContactsMade)).toBe(1);
    expect(await drillTotal(admin, a.drill.assignmentsReceived)).toBe(1);
    expect(await drillTotal(admin, r.drill.won)).toBe(1);
    expect(await drillTotal(admin, r.drill.leadsCreated)).toBe(1);
    expect(await drillTotal(admin, unassigned.drill.firstContactsOwned)).toBe(1);
    expect(await drillTotal(admin, detail.totals.drill.leadsCreated)).toBe(2);

    // Sources group case-insensitively.
    expect(detail.sources).toEqual([
      expect.objectContaining({ source: 'website', leadsCreated: 2, won: 1 }),
    ]);

    // The agent filter uses each number's own attribution.
    const onlyAsha = dataOf<PeriodDetail>(
      await get(admin, 'period-detail', { period, agentId: asha.id }).expect(200),
    );
    expect(onlyAsha.totals.firstContact.owned).toBe(1);
    expect(onlyAsha.totals.outcomes.won).toBe(0);
    expect(onlyAsha.agents.map((x) => x.agentId)).toEqual([asha.id]);
  });

  it('reports older leads without recorded response or SLA as not recorded', async () => {
    const { tenant, admin, agents } = await business(1);
    const lead = await createLead(admin, { assignedTo: at(agents, 0).id });
    await inTenant(tenant, () =>
      Lead.collection.updateOne(
        { _id: new Types.ObjectId(lead), tenantId: tenant._id },
        {
          $set: { firstContactAt: new Date(), status: 'contacted' },
          $unset: {
            firstContactOwner: '',
            firstContactResponseMs: '',
            firstContactSlaMet: '',
            firstContactSlaDueAt: '',
          },
        },
      ),
    );
    const period = dateKeyIn(tenant.timezone).slice(0, 7);
    const detail = dataOf<PeriodDetail>(await get(admin, 'period-detail', { period }).expect(200));
    expect(detail.totals.firstContact).toEqual({
      owned: 1,
      medianResponseMs: null,
      responseNotMeasured: 1,
    });
    expect(detail.totals.firstContactSla).toMatchObject({
      met: 0,
      missed: 0,
      rate: null,
      notRecorded: 1,
    });
    // The current owner is credited (documented fallback for older leads).
    expect(rowOf(detail, at(agents, 0).id).firstContact.owned).toBe(1);
  });

  it('counts Won / Lost in the month they closed', async () => {
    const { tenant, admin, agents } = await business(1);
    const agent = at(agents, 0);
    const lead = await createLead(admin, { assignedTo: agent.id });
    await logCall(agent, lead);
    await setStatus(agent, lead, { status: 'lost', lostReason: 'Price' });
    await backdate(tenant, lead, {
      createdAt: new Date('2025-01-10T10:00:00Z'),
      closedAt: new Date('2025-02-10T10:00:00Z'),
    });
    const data = dataOf<PeriodsReport>(
      await get(admin, 'periods', { granularity: 'month', from: '2025-01', to: '2025-02' }).expect(
        200,
      ),
    );
    expect(data.periods.map((p) => [p.cohort.leadsCreated, p.outcomes.lost])).toEqual([
      [1, 0],
      [0, 1],
    ]);
    const feb = dataOf<PeriodDetail>(
      await get(admin, 'period-detail', { period: '2025-02' }).expect(200),
    );
    expect(feb.lostReasons).toEqual([{ reason: 'Price', count: 1 }]);
  });
});

describe('GET /reports/trends', () => {
  it('returns day buckets up to today, from the same numbers as the periods', async () => {
    const { tenant, admin } = await business(0);
    await createLead(admin, {});
    const today = dateKeyIn(tenant.timezone);
    const month = today.slice(0, 7);
    const data = dataOf<TrendsReport>(
      await get(admin, 'trends', {
        granularity: 'day',
        from: `${month}-01`,
        to: `${month}-28`,
      }).expect(200),
    );
    const last = at(data.buckets, data.buckets.length - 1);
    expect(last.key <= today).toBe(true);
    expect(data.buckets.every((b) => b.key.startsWith(month))).toBe(true);
    expect(data.buckets.reduce((s, b) => s + b.leads, 0)).toBe(
      Number(today.slice(8)) <= 28 ? 1 : 0,
    );
    const year = dataOf<TrendsReport>(
      await get(admin, 'trends', {
        granularity: 'month',
        from: `${today.slice(0, 4)}-01-01`,
        to: `${today.slice(0, 4)}-12-31`,
      }).expect(200),
    );
    expect(year.buckets.map((b) => b.key).at(-1)).toBe(month);
    expect(year.buckets.find((b) => b.key === month)?.leads).toBe(1);
  });
});

describe('GET /reports/export.csv', () => {
  it('matches the JSON it is built from, and escapes formulas', async () => {
    const { tenant, admin, agents } = await business(1);
    const agent = at(agents, 0);
    const lead = await createLead(admin, { assignedTo: agent.id, source: '=HYPERLINK("x")' });
    await logCall(agent, lead);
    await setStatus(agent, lead, { status: 'won', wonValue: 250_000 });
    const month = dateKeyIn(tenant.timezone).slice(0, 7);

    const json = dataOf<PeriodsReport>(
      await get(admin, 'periods', { granularity: 'month', from: month, to: month }).expect(200),
    );
    const res = await get(admin, 'export.csv', {
      report: 'periods',
      granularity: 'month',
      from: month,
      to: month,
    }).expect(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    // The app (another origin) reads the file name from Content-Disposition.
    const fromApp = await get(admin, 'export.csv', {
      report: 'periods',
      granularity: 'month',
      from: month,
      to: month,
    })
      .set('Origin', ALLOWED_ORIGIN)
      .expect(200);
    expect(fromApp.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    expect(fromApp.headers['access-control-expose-headers']).toMatch(/Content-Disposition/i);
    expect(fromApp.headers['content-disposition']).toBe(
      `attachment; filename="scoop-report-periods-${month}_${month}.csv"`,
    );
    expect(res.headers['content-disposition']).toContain(`scoop-report-periods-${month}_${month}`);
    const [header = [], row = [], total = []] = parseCsv(res.text);
    const cell = (cells: string[], name: string) => cells[header.indexOf(name)];
    const p = at(json.periods, 0);
    expect(cell(row, 'Period')).toBe(month);
    expect(cell(row, 'Leads created')).toBe(String(p.cohort.leadsCreated));
    expect(cell(row, 'Won (closed in period)')).toBe(String(p.outcomes.won));
    expect(cell(row, 'First contacts owned')).toBe(String(p.firstContact.owned));
    expect(cell(row, 'SLA met')).toBe(String(p.firstContactSla.met));
    expect(cell(row, 'Median response (working minutes)')).toBe(
      (Number(p.firstContact.medianResponseMs) / 60_000).toFixed(1),
    );
    expect(cell(total, 'Leads created')).toBe(String(json.totals.cohort.leadsCreated));

    const agentsCsv = parseCsv(
      (await get(admin, 'export.csv', { report: 'agents', period: month }).expect(200)).text,
    );
    const detail = dataOf<PeriodDetail>(
      await get(admin, 'period-detail', { period: month }).expect(200),
    );
    const agentRow = agentsCsv.find((r) => r[0] === rowOf(detail, agent.id).name) ?? [];
    expect(agentRow[agentsCsv[0]?.indexOf('Won (closed in period)') ?? -1]).toBe(
      String(rowOf(detail, agent.id).outcomes.won),
    );

    const sources = (
      await get(admin, 'export.csv', { report: 'sources', period: month }).expect(200)
    ).text;
    expect(sources).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it('needs the right parameters and an admin', async () => {
    const { admin, agents } = await business(1);
    await get(admin, 'export.csv', { report: 'periods', period: '2025' }).expect(400);
    await get(admin, 'export.csv', { report: 'agents' }).expect(400);
    await get(at(agents, 0), 'export.csv', { report: 'agents', period: '2025' }).expect(403);
  });
});

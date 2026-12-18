// `npm run perf:check [-- --leads 50000 --runs 40]`   (development only)
// PRD §9 performance targets: lead list / detail p95 < 300 ms, dashboard < 1 s.
// Seeds one business with 50,000 leads (plus their history and follow-ups) into a throwaway
// in-memory MongoDB, then times the real API in-process (Express, middleware, Mongoose, the
// same indexes as production). Nothing is written to Atlas or to your .env database.
import { parseArgs } from 'node:util';
import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import { Activity } from '../src/modules/leads/activity.model.js';
import { FollowUp } from '../src/modules/followUps/followUp.model.js';
import { Lead } from '../src/modules/leads/lead.model.js';
import { LEAD_STATUSES, type LeadStatus } from '../src/modules/leads/lead.rules.js';
import { makeMember, makeTenant, type TestUser } from '../src/test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../src/test/memoryMongo.js';
import { createTestApp } from '../src/test/testApp.js';
import { configureLogger } from '../src/utils/logger.js';

if (process.env.NODE_ENV === 'production') {
  console.log('perf:check is a development tool; refusing to run with NODE_ENV=production.');
  process.exit(1);
}

const { values } = parseArgs({
  options: {
    leads: { type: 'string', default: '50000' },
    runs: { type: 'string', default: '40' },
    agents: { type: 'string', default: '20' },
  },
  strict: true,
});
const LEADS = Number(values.leads);
const RUNS = Number(values.runs);
const AGENTS = Number(values.agents);
const DAY = 86_400_000;
const HOUR = 3_600_000;

configureLogger({ nodeEnv: 'test', level: 'error' });

// Deterministic pseudo-random numbers, so two runs seed the same data.
let seed = 42;
const rand = () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
};
const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)] as T;
const weighted = <T>(pairs: [T, number][]): T => {
  let r = rand();
  for (const [value, weight] of pairs) {
    r -= weight;
    if (r <= 0) return value;
  }
  return pairs[0]?.[0] as T;
};

const SOURCES = ['Website', 'Facebook', 'Referral', '99acres', 'Walk-in', 'Google Ads'];
const REASONS = ['Price', 'No response', 'Wrong number', 'Not interested', 'Chose competitor'];
const CITIES = ['Pune', 'Mumbai', 'Bengaluru', 'Delhi', 'Hyderabad', 'Chennai', 'Kolkata'];
const FIRST = ['Aarav', 'Diya', 'Kabir', 'Meera', 'Rohan', 'Isha', 'Vihaan', 'Anaya', 'Arjun'];
const LAST = ['Sharma', 'Patel', 'Reddy', 'Iyer', 'Nair', 'Gupta', 'Khan', 'Das', 'Mehta'];

async function seedBusiness() {
  const tenant = await makeTenant('Perf Realty');
  const admin = await makeMember(tenant, 'admin@perf.example', 'admin');
  const agents: TestUser[] = [];
  for (let i = 0; i < AGENTS; i += 1) {
    agents.push(await makeMember(tenant, `agent${String(i)}@perf.example`, 'agent'));
  }

  const now = Date.now();
  const leads: Record<string, unknown>[] = [];
  const activities: Record<string, unknown>[] = [];
  const followUps: Record<string, unknown>[] = [];
  for (let i = 0; i < LEADS; i += 1) {
    const _id = new Types.ObjectId();
    const createdAt = new Date(now - rand() * 180 * DAY);
    const status = weighted<LeadStatus>([
      ['new', 0.3],
      ['contacted', 0.25],
      ['qualified', 0.15],
      ['won', 0.12],
      ['lost', 0.18],
    ]);
    const agent = rand() < 0.95 ? pick(agents) : null;
    const contacted = status !== 'new';
    const firstContactAt = contacted ? new Date(createdAt.getTime() + rand() * 8 * HOUR) : null;
    const closed = status === 'won' || status === 'lost';
    const closedAt = closed
      ? new Date(Math.min(now, createdAt.getTime() + (1 + rand() * 30) * DAY))
      : null;
    const open = !closed;
    const nextFollowUpAt = open && rand() < 0.35 ? new Date(now + (rand() - 0.3) * 7 * DAY) : null;
    const phone = 9_000_000_000 + i;
    leads.push({
      _id,
      tenantId: tenant._id,
      name: `${pick(FIRST)} ${pick(LAST)} ${String(i)}`,
      phoneE164: `+91${String(phone)}`,
      email: rand() < 0.6 ? `lead${String(i)}@example.com` : null,
      city: pick(CITIES),
      source: rand() < 0.9 ? pick(SOURCES) : null,
      extra: {},
      status,
      lostReason: status === 'lost' ? pick(REASONS) : null,
      wonValue: status === 'won' ? Math.round(1_00_000 + rand() * 50_00_000) * 100 : null,
      assignedTo: agent?.user._id ?? null,
      assignedAt: agent ? createdAt : null,
      firstContactAt,
      lastActivityAt: firstContactAt ?? createdAt,
      nextFollowUpAt,
      closedAt,
      flags: {
        overdue: status === 'new' && rand() < 0.15,
        stale: open && rand() < 0.08,
        overdueAt: null,
        staleAt: null,
        needsAssignment: !agent && rand() < 0.5,
      },
      doNotCall: rand() < 0.02,
      importId: null,
      createdBy: admin.user._id,
      isDeleted: rand() < 0.01,
      deletedAt: null,
      createdAt,
      updatedAt: createdAt,
      __v: 0,
    });
    // History: about two entries per lead (calls, status changes), more for worked leads.
    const entries = contacted ? 1 + Math.floor(rand() * 4) : 0;
    for (let k = 0; k < entries; k += 1) {
      activities.push({
        tenantId: tenant._id,
        leadId: _id,
        actorId: agent?.user._id ?? admin.user._id,
        type: k === 0 ? 'call' : pick(['call', 'whatsapp', 'note']),
        payload: { outcome: 'connected' },
        createdAt: new Date(createdAt.getTime() + (k + 1) * HOUR),
      });
    }
    if (status === 'lost' && rand() < 0.3) {
      activities.push({
        tenantId: tenant._id,
        leadId: _id,
        actorId: agent?.user._id ?? admin.user._id,
        type: 'status_changed',
        payload: { from: 'contacted', to: 'qualified' },
        createdAt: new Date(createdAt.getTime() + 6 * HOUR),
      });
    }
    if (nextFollowUpAt && agent) {
      followUps.push({
        tenantId: tenant._id,
        leadId: _id,
        agentId: agent.user._id,
        dueAt: nextFollowUpAt,
        status: 'pending',
        note: null,
        createdAt,
        updatedAt: createdAt,
      });
    }
  }
  for (let i = 0; i < leads.length; i += 5_000) {
    await Lead.collection.insertMany(leads.slice(i, i + 5_000), { ordered: false });
  }
  for (let i = 0; i < activities.length; i += 10_000) {
    await Activity.collection.insertMany(activities.slice(i, i + 10_000), { ordered: false });
  }
  if (followUps.length > 0) await FollowUp.collection.insertMany(followUps, { ordered: false });
  const firstAgent = agents[0];
  if (!firstAgent) throw new Error('Seed at least one agent');
  return {
    admin,
    agent: firstAgent,
    sampleLeadId: String(leads[Math.floor(LEADS / 2)]?._id),
    counts: { leads: leads.length, activities: activities.length, followUps: followUps.length },
  };
}

function percentile(sorted: number[], p: number): number {
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)] ?? 0;
}

async function main() {
  const started = Date.now();
  await startMemoryMongo();
  const { app } = createTestApp();
  const data = await seedBusiness();
  console.log(
    `Seeded ${data.counts.leads.toLocaleString()} leads, ${data.counts.activities.toLocaleString()} activities, ${data.counts.followUps.toLocaleString()} follow-ups in ${String(Math.round((Date.now() - started) / 1000))} s (in-memory MongoDB, ${String(AGENTS)} agents).`,
  );

  const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
  const endOfToday = new Date(new Date().setHours(23, 59, 59, 999)).toISOString();
  const agentId = data.agent.id;
  const cases: { name: string; target: number; url: string; who: TestUser }[] = [
    { name: 'Leads: first page (newest)', target: 300, url: '/leads', who: data.admin },
    {
      name: 'Leads: open, by agent',
      target: 300,
      url: `/leads?status=new,contacted,qualified&assignedTo=${agentId}`,
      who: data.admin,
    },
    { name: 'Leads: search "Patel"', target: 300, url: '/leads?search=Patel', who: data.admin },
    {
      name: 'Leads: search by phone',
      target: 300,
      url: '/leads?search=9000025000',
      who: data.admin,
    },
    { name: 'Leads: overdue flag', target: 300, url: '/leads?flags=overdue', who: data.admin },
    {
      name: 'Leads: won, closed in 30 days',
      target: 300,
      url: `/leads?status=won&dateField=closedAt&from=${day(-29)}&to=${day(0)}`,
      who: data.admin,
    },
    {
      name: 'Leads: page 40, oldest first',
      target: 300,
      url: '/leads?page=40&sort=oldest',
      who: data.admin,
    },
    {
      name: 'Leads: agent, follow-ups due',
      target: 300,
      url: `/leads?followUpDueBefore=${encodeURIComponent(endOfToday)}&sort=followUp`,
      who: data.agent,
    },
    { name: 'Lead detail', target: 300, url: `/leads/${data.sampleLeadId}`, who: data.admin },
    {
      name: 'Lead history',
      target: 300,
      url: `/leads/${data.sampleLeadId}/activities`,
      who: data.admin,
    },
    { name: 'Dashboard: last 30 days', target: 1000, url: '/reports/summary', who: data.admin },
    {
      name: 'Dashboard: last 90 days',
      target: 1000,
      url: `/reports/summary?from=${day(-89)}&to=${day(0)}`,
      who: data.admin,
    },
    {
      name: 'Dashboard: 180 days, all leads',
      target: 1000,
      url: `/reports/summary?from=${day(-180)}&to=${day(0)}`,
      who: data.admin,
    },
    {
      name: 'Agent page (one agent, 90 days)',
      target: 1000,
      url: `/reports/summary?from=${day(-89)}&to=${day(0)}&agentId=${agentId}`,
      who: data.admin,
    },
    { name: 'Agent stats card', target: 300, url: '/reports/me', who: data.agent },
  ];

  const rows: string[] = [];
  let failed = 0;
  for (const c of cases) {
    const call = () => request(app).get(`/api/v1${c.url}`).set(c.who.headers);
    for (let i = 0; i < 3; i += 1) await call(); // warm-up
    const times: number[] = [];
    for (let i = 0; i < RUNS; i += 1) {
      const t0 = performance.now();
      const res = await call();
      times.push(performance.now() - t0);
      if (res.status !== 200) throw new Error(`${c.name}: HTTP ${String(res.status)}`);
    }
    times.sort((a, b) => a - b);
    const p50 = percentile(times, 50);
    const p95 = percentile(times, 95);
    const ok = p95 < c.target;
    if (!ok) failed += 1;
    rows.push(
      `| ${c.name} | ${p50.toFixed(0)} ms | ${p95.toFixed(0)} ms | < ${String(c.target)} ms | ${ok ? 'pass' : 'FAIL'} |`,
    );
  }
  console.log('');
  console.log('| Request | p50 | p95 | Target (p95) | Result |');
  console.log('| --- | --- | --- | --- | --- |');
  for (const row of rows) console.log(row);
  console.log('');
  console.log(
    `${String(RUNS)} timed requests each after 3 warm-up requests; node ${process.version}; statuses: ${LEAD_STATUSES.join(', ')}.`,
  );
  await mongoose.disconnect();
  await stopMemoryMongo();
  process.exitCode = failed > 0 ? 1 : 0;
}

await main();

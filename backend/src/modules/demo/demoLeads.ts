// Demo leads for `npm run db:seed` and the public demo (db:seed-demo, nightly reset): ~30 per
// business, spread across agents and every status, with a matching activity timeline. Must run inside runWithTenant() for that business.
// Idempotent: skipped when the business already has leads in its demo phone range.
import type { Types } from 'mongoose';
import { Activity } from '../leads/activity.model.js';
import { Lead } from '../leads/lead.model.js';
import type { LeadStatus } from '../leads/lead.rules.js';
import { DEFAULT_LOST_REASONS } from '../tenants/tenant.model.js';

const FIRST = [
  'Aarav',
  'Diya',
  'Kabir',
  'Ananya',
  'Vihaan',
  'Isha',
  'Reyansh',
  'Meera',
  'Arnav',
  'Sara',
];
const LAST = [
  'Sharma',
  'Patel',
  'Reddy',
  'Gupta',
  'Khan',
  'Menon',
  'Joshi',
  'Singh',
  'Bose',
  'Pillai',
];
const CITIES = [
  'Mumbai',
  'Pune',
  'Bengaluru',
  'Delhi',
  'Hyderabad',
  'Chennai',
  'Kolkata',
  'Jaipur',
];
const SOURCES = ['Facebook Ads', 'Website', 'Referral', 'Google Ads', 'Walk-in'];

// 30 leads: 8 new, 7 contacted, 5 qualified, 5 won, 5 lost.
const STATUS_PLAN: LeadStatus[] = [
  ...Array<LeadStatus>(8).fill('new'),
  ...Array<LeadStatus>(7).fill('contacted'),
  ...Array<LeadStatus>(5).fill('qualified'),
  ...Array<LeadStatus>(5).fill('won'),
  ...Array<LeadStatus>(5).fill('lost'),
];

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export async function seedDemoLeads(input: {
  agentIds: Types.ObjectId[];
  adminId: Types.ObjectId | null;
  /** Three digits after "+91 9", different per business, so phones don't collide. */
  phonePrefix: string;
  /** For the business's domain in demo emails. */
  emailDomain: string;
}): Promise<number> {
  const prefix = `+919${input.phonePrefix}`;
  if (await Lead.exists({ phoneE164: { $regex: `^\\${prefix}` } })) return 0;
  const now = Date.now();
  let created = 0;

  for (const [i, status] of STATUS_PLAN.entries()) {
    const first = FIRST[i % FIRST.length] ?? 'Demo';
    const last = LAST[(i * 3) % LAST.length] ?? 'Lead';
    // The first three New leads stay unassigned, so the admin has something to assign.
    const unassigned = status === 'new' && i < 3;
    const agent = unassigned ? null : (input.agentIds[i % input.agentIds.length] ?? null);
    const createdAt = new Date(now - (30 - i) * 0.7 * DAY - (i % 5) * HOUR);
    const firstContactAt =
      status === 'new' ? null : new Date(createdAt.getTime() + (1 + (i % 6)) * HOUR);
    const lastActivityAt = firstContactAt
      ? new Date(firstContactAt.getTime() + (i % 3) * DAY)
      : null;
    // Some open leads have a follow-up: a few due already, a few later this week.
    const nextFollowUpAt =
      (status === 'contacted' || status === 'qualified') && i % 2 === 0
        ? new Date(now + ((i % 4) - 1) * DAY)
        : null;

    const lead = new Lead({
      name: `${first} ${last}`,
      phoneE164: `${prefix}${String(100_000 + i * 137).padStart(6, '0')}`,
      email: i % 3 === 0 ? `${first}.${last}${String(i)}@${input.emailDomain}`.toLowerCase() : null,
      city: CITIES[i % CITIES.length] ?? null,
      source: SOURCES[i % SOURCES.length] ?? null,
      status,
      lostReason:
        status === 'lost'
          ? (DEFAULT_LOST_REASONS[i % DEFAULT_LOST_REASONS.length] ?? 'Other')
          : null,
      // Paise: ₹25,000 to ₹2,25,000.
      wonValue: status === 'won' ? (25_000 + (i % 5) * 50_000) * 100 : null,
      assignedTo: agent,
      assignedAt: agent ? new Date(createdAt.getTime() + 5 * 60_000) : null,
      firstContactAt,
      lastActivityAt,
      nextFollowUpAt,
      closedAt: status === 'won' || status === 'lost' ? lastActivityAt : null,
      doNotCall: i === 9,
      createdBy: input.adminId,
      createdAt,
      updatedAt: lastActivityAt ?? createdAt,
    });
    await lead.save({ timestamps: false });
    created += 1;

    const timeline: { type: string; at: Date; actorId: Types.ObjectId | null; payload: object }[] =
      [
        {
          type: 'created',
          at: createdAt,
          actorId: input.adminId,
          payload: { source: lead.source },
        },
      ];
    if (agent) {
      timeline.push({
        type: 'assigned',
        at: new Date(createdAt.getTime() + 5 * 60_000),
        actorId: input.adminId,
        payload: { from: null, to: agent },
      });
    }
    if (firstContactAt) {
      timeline.push(
        { type: 'call', at: firstContactAt, actorId: agent, payload: { outcome: 'interested' } },
        {
          type: 'status_changed',
          at: firstContactAt,
          actorId: agent,
          payload: { from: 'new', to: 'contacted', automatic: true },
        },
      );
    }
    if (status === 'qualified' || status === 'won' || status === 'lost') {
      const at = lastActivityAt ?? createdAt;
      const from = status === 'qualified' || i % 2 === 0 ? 'contacted' : 'qualified';
      if (from === 'qualified') {
        timeline.push({
          type: 'status_changed',
          at,
          actorId: agent,
          payload: { from: 'contacted', to: 'qualified' },
        });
      }
      if (status !== 'qualified') {
        timeline.push({
          type: 'status_changed',
          at,
          actorId: agent,
          payload: {
            from,
            to: status,
            ...(status === 'lost' ? { lostReason: lead.lostReason } : { wonValue: lead.wonValue }),
          },
        });
      } else {
        timeline.push({
          type: 'status_changed',
          at,
          actorId: agent,
          payload: { from: 'contacted', to: 'qualified' },
        });
      }
    }

    for (const entry of timeline) {
      const activity = new Activity({
        leadId: lead._id,
        actorId: entry.actorId,
        type: entry.type,
        payload: entry.payload,
        createdAt: entry.at,
      });
      await activity.save({ timestamps: false });
    }
  }
  return created;
}

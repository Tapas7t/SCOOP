// PRD §5 / §8: every tenant-scoped endpoint, called with ANOTHER business's token, must not
// read or change this business's data. Endpoints that take an id answer 404 (or 403 where the
// role is wrong first); list / "my" endpoints answer with the caller's own data only. The last
// test fails if a new route is added without a case here.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../modules/auth/password.js';
import { Session } from '../modules/auth/session.model.js';
import { FollowUp } from '../modules/followUps/followUp.model.js';
import { Import } from '../modules/imports/import.model.js';
import { Activity } from '../modules/leads/activity.model.js';
import { Lead } from '../modules/leads/lead.model.js';
import { Notification } from '../modules/notifications/notification.model.js';
import { Tenant, type TenantDocument } from '../modules/tenants/tenant.model.js';
import { User } from '../modules/users/user.model.js';
import { inTenant, makeMember, makeTenant, type TestUser } from './fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from './memoryMongo.js';
import { createTestApp } from './testApp.js';

const { app } = createTestApp();

let tenantA: TenantDocument;
let adminA: TestUser;
let agentA: TestUser;
let adminB: TestUser;
let agentB: TestUser;
const ids = { lead: '', followUp: '', importId: '', session: '', notification: '', note: '' };
/** Strings of business A that must never appear in a response to business B. */
const secrets: string[] = [];

type Who = 'adminB' | 'agentB';
interface Case {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  /** The route as declared (used for the coverage check). */
  route: string;
  /** The URL called, with business A's ids filled in. */
  url: () => string;
  body?: () => object;
  who: Who;
  /** 'denied': 404 or 403. 'own': 2xx, with nothing of business A in the response. */
  expect: 'denied' | 'own';
  attach?: boolean;
}

/** The current year: report periods may not be in the future. */
const YEAR = String(new Date().getUTCFullYear());
const future = () => new Date(Date.now() + 86_400_000).toISOString();
const CASES: Case[] = [
  // Leads
  { method: 'GET', route: '/leads', url: () => '/leads', who: 'adminB', expect: 'own' },
  {
    method: 'POST',
    route: '/leads',
    // Same phone as A's lead: B must not get A's DUPLICATE_LEAD.
    url: () => '/leads',
    body: () => ({ name: 'B lead', phone: '+919700000001' }),
    who: 'adminB',
    expect: 'own',
  },
  {
    method: 'GET',
    route: '/leads/export',
    url: () => '/leads/export',
    who: 'adminB',
    expect: 'own',
  },
  {
    method: 'POST',
    route: '/leads/assign',
    url: () => '/leads/assign',
    body: () => ({ leadIds: [ids.lead], agentId: agentB.id }),
    who: 'adminB',
    expect: 'own',
  },
  {
    method: 'POST',
    route: '/leads/assign',
    url: () => '/leads/assign',
    body: () => ({ leadIds: [ids.lead], agentId: agentA.id }),
    who: 'adminB',
    expect: 'denied',
  },
  {
    method: 'GET',
    route: '/leads/:id',
    url: () => `/leads/${ids.lead}`,
    who: 'adminB',
    expect: 'denied',
  },
  {
    method: 'GET',
    route: '/leads/:id',
    url: () => `/leads/${ids.lead}`,
    who: 'agentB',
    expect: 'denied',
  },
  {
    method: 'PATCH',
    route: '/leads/:id',
    url: () => `/leads/${ids.lead}`,
    body: () => ({ name: 'Hijacked' }),
    who: 'adminB',
    expect: 'denied',
  },
  {
    method: 'DELETE',
    route: '/leads/:id',
    url: () => `/leads/${ids.lead}`,
    who: 'adminB',
    expect: 'denied',
  },
  {
    method: 'POST',
    route: '/leads/:id/erase',
    url: () => `/leads/${ids.lead}/erase`,
    who: 'adminB',
    expect: 'denied',
  },
  {
    method: 'POST',
    route: '/leads/:id/status',
    url: () => `/leads/${ids.lead}/status`,
    body: () => ({ status: 'qualified' }),
    who: 'adminB',
    expect: 'denied',
  },
  {
    method: 'POST',
    route: '/leads/:id/activities',
    url: () => `/leads/${ids.lead}/activities`,
    body: () => ({ type: 'note', note: 'Injected' }),
    who: 'agentB',
    expect: 'denied',
  },
  {
    method: 'GET',
    route: '/leads/:id/activities',
    url: () => `/leads/${ids.lead}/activities`,
    who: 'adminB',
    expect: 'denied',
  },
  {
    method: 'PATCH',
    route: '/leads/:id/activities/:activityId/note',
    url: () => `/leads/${ids.lead}/activities/${ids.note}/note`,
    body: () => ({ note: 'Overwritten' }),
    who: 'adminB',
    expect: 'denied',
  },
  {
    method: 'DELETE',
    route: '/leads/:id/activities/:activityId/note',
    url: () => `/leads/${ids.lead}/activities/${ids.note}/note`,
    who: 'adminB',
    expect: 'denied',
  },
  {
    method: 'POST',
    route: '/leads/:id/follow-up',
    url: () => `/leads/${ids.lead}/follow-up`,
    body: () => ({ dueAt: future() }),
    who: 'adminB',
    expect: 'denied',
  },
  // Follow-ups
  { method: 'GET', route: '/follow-ups', url: () => '/follow-ups', who: 'agentB', expect: 'own' },
  {
    method: 'PATCH',
    route: '/follow-ups/:id',
    url: () => `/follow-ups/${ids.followUp}`,
    body: () => ({ action: 'done' }),
    who: 'agentB',
    expect: 'denied',
  },
  {
    method: 'PATCH',
    route: '/follow-ups/:id',
    url: () => `/follow-ups/${ids.followUp}`,
    body: () => ({ action: 'cancel' }),
    who: 'adminB',
    expect: 'denied',
  },
  // Imports
  { method: 'GET', route: '/imports', url: () => '/imports', who: 'adminB', expect: 'own' },
  {
    method: 'POST',
    route: '/imports',
    url: () => '/imports',
    who: 'adminB',
    expect: 'own',
    attach: true,
  },
  {
    method: 'GET',
    route: '/imports/:id',
    url: () => `/imports/${ids.importId}`,
    who: 'adminB',
    expect: 'denied',
  },
  {
    method: 'POST',
    route: '/imports/:id/check',
    url: () => `/imports/${ids.importId}/check`,
    body: () => ({ mapping: { name: 'Name', phone: 'Phone' } }),
    who: 'adminB',
    expect: 'denied',
  },
  {
    method: 'POST',
    route: '/imports/:id/confirm',
    url: () => `/imports/${ids.importId}/confirm`,
    body: () => ({
      mapping: { name: 'Name', phone: 'Phone' },
      duplicatePolicy: 'skip',
      distribution: 'none',
    }),
    who: 'adminB',
    expect: 'denied',
  },
  {
    method: 'GET',
    route: '/imports/:id/errors.csv',
    url: () => `/imports/${ids.importId}/errors.csv`,
    who: 'adminB',
    expect: 'denied',
  },
  // Notifications
  {
    method: 'GET',
    route: '/notifications',
    url: () => '/notifications',
    who: 'adminB',
    expect: 'own',
  },
  {
    method: 'POST',
    route: '/notifications/read',
    url: () => '/notifications/read',
    body: () => ({ ids: [ids.notification] }),
    who: 'adminB',
    expect: 'own',
  },
  // Team
  { method: 'GET', route: '/team', url: () => '/team', who: 'adminB', expect: 'own' },
  {
    method: 'GET',
    route: '/team/:id',
    url: () => `/team/${agentA.id}`,
    who: 'adminB',
    expect: 'denied',
  },
  {
    method: 'GET',
    route: '/team/:id/activity',
    url: () => `/team/${agentA.id}/activity`,
    who: 'adminB',
    expect: 'denied',
  },
  {
    // TEAM-6: the new member lands in the caller's business (A's phone is not reused).
    method: 'POST',
    route: '/team/members',
    url: () => '/team/members',
    body: () => ({
      name: 'B temp member',
      phone: '+919700000077',
      role: 'agent',
      temporaryPassword: 'Temp-pass-b1',
    }),
    who: 'adminB',
    expect: 'own',
  },
  {
    method: 'POST',
    route: '/team/invites',
    url: () => '/team/invites',
    body: () => ({ email: 'new-b@isolation-b.example', name: 'New B', role: 'agent' }),
    who: 'adminB',
    expect: 'own',
  },
  {
    method: 'PATCH',
    route: '/team/:id',
    url: () => `/team/${agentA.id}`,
    body: () => ({ role: 'admin' }),
    who: 'adminB',
    expect: 'denied',
  },
  {
    method: 'POST',
    route: '/team/:id/deactivate',
    url: () => `/team/${agentA.id}/deactivate`,
    body: () => ({ handover: 'redistribute' }),
    who: 'adminB',
    expect: 'denied',
  },
  // Settings and reports
  { method: 'GET', route: '/settings', url: () => '/settings', who: 'adminB', expect: 'own' },
  {
    method: 'PATCH',
    route: '/settings',
    url: () => '/settings',
    body: () => ({ openLeadCap: 5 }),
    who: 'adminB',
    expect: 'own',
  },
  {
    method: 'POST',
    route: '/settings/delete-business',
    url: () => '/settings/delete-business',
    // A's name: refused, because it must match the CALLER's business.
    body: () => ({ confirmName: 'Isolation A' }),
    who: 'adminB',
    expect: 'denied',
  },
  {
    method: 'GET',
    route: '/reports/summary',
    url: () => '/reports/summary',
    who: 'adminB',
    expect: 'own',
  },
  {
    method: 'GET',
    route: '/reports/summary',
    url: () => `/reports/summary?agentId=${agentA.id}`,
    who: 'adminB',
    expect: 'denied',
  },
  { method: 'GET', route: '/reports/me', url: () => '/reports/me', who: 'agentB', expect: 'own' },
  {
    method: 'GET',
    route: '/reports/periods',
    url: () => `/reports/periods?granularity=year&from=${YEAR}&to=${YEAR}`,
    who: 'adminB',
    expect: 'own',
  },
  {
    method: 'GET',
    route: '/reports/periods',
    url: () => `/reports/periods?granularity=year&from=${YEAR}&to=${YEAR}&agentId=${agentA.id}`,
    who: 'adminB',
    expect: 'denied',
  },
  {
    method: 'GET',
    route: '/reports/period-detail',
    url: () => `/reports/period-detail?period=${YEAR}`,
    who: 'adminB',
    expect: 'own',
  },
  {
    method: 'GET',
    route: '/reports/period-detail',
    url: () => `/reports/period-detail?period=${YEAR}&agentId=${agentA.id}`,
    who: 'adminB',
    expect: 'denied',
  },
  {
    method: 'GET',
    route: '/reports/trends',
    url: () => `/reports/trends?granularity=month&from=${YEAR}-01-01&to=${YEAR}-12-31`,
    who: 'adminB',
    expect: 'own',
  },
  {
    method: 'GET',
    route: '/reports/trends',
    url: () =>
      `/reports/trends?granularity=month&from=${YEAR}-01-01&to=${YEAR}-12-31&agentId=${agentA.id}`,
    who: 'adminB',
    expect: 'denied',
  },
  {
    method: 'GET',
    route: '/reports/export.csv',
    url: () => `/reports/export.csv?report=agents&period=${YEAR}`,
    who: 'adminB',
    expect: 'own',
  },
  {
    method: 'GET',
    route: '/reports/export.csv',
    url: () => `/reports/export.csv?report=agents&period=${YEAR}&agentId=${agentA.id}`,
    who: 'adminB',
    expect: 'denied',
  },
  // The signed-in user's own records
  { method: 'GET', route: '/users/me', url: () => '/users/me', who: 'agentB', expect: 'own' },
  {
    // Changes only the caller's own password (agent B has one, set in beforeAll).
    method: 'POST',
    route: '/auth/change-password',
    url: () => '/auth/change-password',
    body: () => ({ currentPassword: 'agent-b-pass-1', newPassword: 'Agent-b-pass-2' }),
    who: 'agentB',
    expect: 'own',
  },
  {
    method: 'PATCH',
    route: '/users/me',
    url: () => '/users/me',
    body: () => ({ name: 'Agent B renamed' }),
    who: 'agentB',
    expect: 'own',
  },
  {
    method: 'GET',
    route: '/users/me/export',
    url: () => '/users/me/export',
    who: 'agentB',
    expect: 'own',
  },
  {
    method: 'PATCH',
    route: '/users/me/email-prefs',
    url: () => '/users/me/email-prefs',
    body: () => ({ dailyDigest: false }),
    who: 'agentB',
    expect: 'own',
  },
  {
    method: 'PATCH',
    route: '/users/me/availability',
    url: () => '/users/me/availability',
    body: () => ({ availability: 'away' }),
    who: 'agentB',
    expect: 'own',
  },
  {
    method: 'GET',
    route: '/auth/sessions',
    url: () => '/auth/sessions',
    who: 'agentB',
    expect: 'own',
  },
  {
    method: 'DELETE',
    route: '/auth/sessions/:id',
    url: () => `/auth/sessions/${ids.session}`,
    who: 'adminB',
    expect: 'denied',
  },
];

/** Not tenant-scoped (no business token involved), each covered by its own tests. */
const NOT_TENANT_SCOPED: Record<string, string> = {
  'POST /auth/login': 'public: signs in; covered by auth.test.ts',
  'POST /auth/refresh': 'cookie only; the session row carries its own tenantId (auth.test.ts)',
  'POST /auth/logout': 'cookie only (auth.test.ts)',
  'POST /auth/invite-preview': 'public, token in body (auth.test.ts)',
  'POST /auth/accept-invite': 'public, token in body (auth.test.ts)',
  'POST /auth/forgot-password': 'public (auth.test.ts)',
  'POST /auth/reset-password': 'public, token in body (auth.test.ts)',
  'GET /auth/signup-options': 'public, no business data (signup.test.ts)',
  'POST /auth/signup': 'public; creates a new business (signup.test.ts)',
  'POST /auth/verify-email': 'public, token in body (signup.test.ts)',
  'POST /auth/resend-verification': 'public, generic answer (signup.test.ts)',
  'POST /platform/auth/login': 'platform owner, separate secret (platform.test.ts)',
  'POST /platform/auth/session': 'platform owner only, own cookie (platformSession.test.ts)',
  'POST /platform/auth/logout': 'platform owner only (platformSecurity.test.ts)',
  'GET /platform/tenants': 'platform owner only; tenant tokens are refused (platform.test.ts)',
  'POST /platform/tenants': 'platform owner only (platform.test.ts)',
  'GET /platform/tenants/:id': 'platform owner only (invitations.test.ts)',
  'POST /platform/tenants/:id/admins/:userId/resend-invite':
    'platform owner only (invitations.test.ts)',
  'PATCH /platform/tenants/:id': 'platform owner only (platform.test.ts)',
  'POST /platform/tenants/:id/approve': 'platform owner only (signup.test.ts)',
  'POST /platform/tenants/:id/reject': 'platform owner only (signup.test.ts)',
  'GET /platform/settings': 'platform owner only (signup.test.ts)',
  'PATCH /platform/settings': 'platform owner only (signup.test.ts)',
};

const who = (w: Who) => (w === 'adminB' ? adminB : agentB);

beforeAll(async () => {
  await startMemoryMongo();
  tenantA = await makeTenant('Isolation A');
  const tenantB = await makeTenant('Isolation B');
  adminA = await makeMember(tenantA, 'admin@isolation-a.example', 'admin');
  agentA = await makeMember(tenantA, 'agent@isolation-a.example', 'agent');
  adminB = await makeMember(tenantB, 'admin@isolation-b.example', 'admin');
  agentB = await makeMember(tenantB, 'agent@isolation-b.example', 'agent');
  agentB.user.passwordHash = await hashPassword('agent-b-pass-1');
  await inTenant(tenantB, () => agentB.user.save());

  await inTenant(tenantA, async () => {
    const lead = await Lead.create({
      name: 'Secret Lead A',
      phoneE164: '+919700000001',
      email: 'secret-a@isolation-a.example',
      status: 'contacted',
      assignedTo: agentA.user._id,
    });
    const followUp = await FollowUp.create({
      leadId: lead._id,
      agentId: agentA.user._id,
      dueAt: new Date(Date.now() + 3_600_000),
    });
    const imp = await Import.create({
      uploadedBy: adminA.user._id,
      fileName: 'secret-a.csv',
      fileSize: 10,
      headers: ['Name', 'Phone'],
      totalRows: 1,
      fileChunks: 1,
    });
    const session = await Session.create({
      userId: agentA.user._id,
      refreshTokenHash: 'a'.repeat(64),
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    const notification = await Notification.create({
      userId: adminA.user._id,
      type: 'lead_overdue',
      title: 'Secret notification A',
      leadId: lead._id,
    });
    const note = await Activity.create({
      leadId: lead._id,
      actorId: agentA.user._id,
      type: 'note',
      payload: { note: 'Secret note A' },
    });
    Object.assign(ids, {
      note: note.id,
      lead: lead.id,
      followUp: followUp.id,
      importId: imp.id,
      session: session.id,
      notification: notification.id,
    });
  });
  secrets.push(
    ids.lead,
    ids.followUp,
    ids.importId,
    ids.session,
    ids.notification,
    agentA.id,
    adminA.id,
    tenantA.id,
    'Secret Lead A',
    'secret-a@isolation-a.example',
    'Secret note A',
    'Secret notification A',
    'secret-a.csv',
    'Isolation A',
  );
}, 180_000);

afterAll(stopMemoryMongo);

describe('tenant isolation: another business token on every endpoint', () => {
  it.each(CASES.map((c) => [`${c.method} ${c.route} as ${c.who} (${c.expect})`, c] as const))(
    '%s',
    async (_name, c) => {
      const user = who(c.who);
      let req = request(app)
        [c.method.toLowerCase() as 'get' | 'post' | 'patch' | 'delete'](`/api/v1${c.url()}`)
        .set(user.headers);
      if (c.attach) {
        req = req.attach('file', Buffer.from('Name,Phone\nB Person,+919700000099\n'), 'b.csv');
      } else if (c.body) {
        req = req.send(c.body());
      }
      const res = await req;
      if (c.expect === 'denied') {
        expect([403, 404, 400]).toContain(res.status);
        // 400 only where the other business's id or name sits in the body: the same answer an
        // id that doesn't exist gets (assign to an agent; the typed business name).
        if (res.status === 400) {
          expect(['/settings/delete-business', '/leads/assign']).toContain(c.route);
        }
      } else {
        expect(res.status).toBeGreaterThanOrEqual(200);
        expect(res.status).toBeLessThan(300);
      }
      const text = res.text;
      for (const secret of secrets) expect(text).not.toContain(secret);
    },
  );

  it("leaves business A's data exactly as it was", async () => {
    const lead = await Lead.collection.findOne({
      _id: new (await import('mongoose')).Types.ObjectId(ids.lead),
    });
    expect(lead).toMatchObject({
      name: 'Secret Lead A',
      status: 'contacted',
      isDeleted: false,
      email: 'secret-a@isolation-a.example',
    });
    expect(String(lead?.assignedTo)).toBe(agentA.id);
    expect(await Activity.collection.countDocuments({ leadId: lead?._id })).toBe(1);
    // The note is untouched: not edited, not deleted.
    const noteDoc = await Activity.collection.findOne({ leadId: lead?._id });
    expect(noteDoc?.payload).toEqual({ note: 'Secret note A' });
    const fu = await FollowUp.collection.findOne({ leadId: lead?._id });
    expect(fu?.status).toBe('pending');
    expect(await FollowUp.collection.countDocuments({ leadId: lead?._id })).toBe(1);
    const imp = await Import.collection.findOne({ fileName: 'secret-a.csv' });
    expect(imp?.status).toBe('uploaded');
    const agent = await User.collection.findOne({ _id: agentA.user._id });
    expect(agent).toMatchObject({ role: 'agent', status: 'active' });
    const note = await Notification.collection.findOne({ title: 'Secret notification A' });
    expect(note?.readAt ?? null).toBeNull();
    // Both of agentA's sessions survive: the one under attack and their own sign-in.
    const { Types } = await import('mongoose');
    expect(
      await Session.collection.countDocuments({
        userId: agentA.user._id,
        _id: { $in: [new Types.ObjectId(ids.session), new Types.ObjectId(agentA.sessionId)] },
      }),
    ).toBe(2);
    expect(await Session.collection.countDocuments({ userId: agentA.user._id })).toBe(2);
    const tenant = await Tenant.findById(tenantA.id).orFail();
    expect(tenant.status).toBe('active');
    expect(tenant.settings?.openLeadCap ?? null).toBeNull();
  });

  it('covers every route (add a case when you add one)', () => {
    const modules = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'modules');
    const MOUNT: Record<string, string> = {
      auth: '/auth',
      users: '/users',
      team: '/team',
      leads: '/leads',
      followUps: '/follow-ups',
      notifications: '/notifications',
      imports: '/imports',
      settings: '/settings',
      reports: '/reports',
      platform: '/platform',
    };
    const declared: string[] = [];
    for (const dir of readdirSync(modules)) {
      const file = join(modules, dir, `${dir}.routes.ts`);
      let source: string;
      try {
        source = readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      const mount = MOUNT[dir];
      expect(mount, `mount point for modules/${dir}`).toBeDefined();
      for (const m of source.matchAll(/router\.(get|post|patch|put|delete)\(\s*'([^']*)'/g)) {
        const path = `${mount ?? ''}${m[2] === '/' ? '' : (m[2] ?? '')}`;
        declared.push(`${(m[1] ?? '').toUpperCase()} ${path}`);
      }
    }
    const covered = new Set(CASES.map((c) => `${c.method} ${c.route}`));
    const missing = declared.filter((r) => !covered.has(r) && !(r in NOT_TENANT_SCOPED));
    expect(missing).toEqual([]);
    expect(declared.length).toBeGreaterThan(40);
  });
});

// Public demo (zero-cost deployment, C8): the three demo businesses and their nightly reset.
//
// Each demo business has one published admin and one published agent (a "login pair"), plus two
// unpublished agents so lead distribution has someone to share with. Separate businesses keep
// one visitor's changes (or a locked-out account) away from the other pairs.
//
// Reset safety: a business is reset only when ALL of these hold, checked again every time.
//   1. Its id is listed in DEMO_TENANT_IDS (configuration, not data).
//   2. The database marks it demo: true (set only by the demo seed).
//   3. It is active and every one of its users has an @demo.invalid address.
//   4. It wasn't reset in the last 20 hours (an atomic claim, so two servers can't both run it).
// Anything else is refused and logged; nothing is deleted. Every query runs inside
// runWithTenant(), so the tenant-scope plugin pins it to that business as well.
// The reset keeps the audit log (append-only) and the published passwords.
import { randomInt } from 'node:crypto';
import { runWithTenant, withoutTenantScope } from '../../db/tenantContext.js';
import { logger } from '../../utils/logger.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { EmailVerification } from '../auth/emailVerification.model.js';
import { Invite } from '../auth/invite.model.js';
import { PasswordReset } from '../auth/passwordReset.model.js';
import { Session } from '../auth/session.model.js';
import { FollowUp } from '../followUps/followUp.model.js';
import { Import, ImportFileChunk, ImportRowIssue } from '../imports/import.model.js';
import { Activity } from '../leads/activity.model.js';
import { Lead } from '../leads/lead.model.js';
import { Notification } from '../notifications/notification.model.js';
import { Tenant } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import type { UserRole } from '../users/user.roles.js';
import { seedDemoLeads } from './demoLeads.js';
import { DEMO_EMAIL_DOMAIN, isDemoEmail } from './demoPolicy.js';

export interface DemoUserDef {
  name: string;
  email: string;
  role: UserRole;
  /** Published login: shown on the landing page with the published password. */
  published: boolean;
}

export interface DemoBusinessDef {
  name: string;
  slug: string;
  /** Three digits after "+91 9" for the demo leads' phones. */
  phonePrefix: string;
  users: DemoUserDef[];
}

const at = (local: string) => `${local}@${DEMO_EMAIL_DOMAIN}`;

export const DEMO_BUSINESSES: readonly DemoBusinessDef[] = [1, 2, 3].map((n) => ({
  name: ['Demo Realty', 'Demo Coaching', 'Demo Interiors'][n - 1] ?? `Demo ${String(n)}`,
  slug: `scoop-demo-${String(n)}`,
  phonePrefix: `90${String(n)}`,
  users: [
    { name: 'Demo Admin', email: at(`admin${String(n)}`), role: 'admin', published: true },
    { name: 'Demo Agent', email: at(`agent${String(n)}`), role: 'agent', published: true },
    { name: 'Riya Sen', email: at(`riya${String(n)}`), role: 'agent', published: false },
    { name: 'Kunal Shah', email: at(`kunal${String(n)}`), role: 'agent', published: false },
  ],
}));

/** One reset per business at most this often, even across servers and restarts. */
export const DEMO_RESET_INTERVAL_MS = 20 * 3_600_000;

const PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** A readable random password for a published demo login (e.g. demo-k7m2-p9xq-4tnb). */
export function generateDemoPassword(): string {
  const group = () =>
    Array.from({ length: 4 }, () => PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)]).join(
      '',
    );
  return `demo-${group()}-${group()}-${group()}`;
}

export type DemoResetOutcome =
  | { tenantId: string; result: 'reset'; leads: number; removed: Record<string, number> }
  | { tenantId: string; result: 'would-reset'; removed: Record<string, number> }
  | { tenantId: string; result: 'not-due' }
  | { tenantId: string; result: 'refused'; reason: string };

export interface DemoResetOptions {
  /** From DEMO_TENANT_IDS. Empty: nothing happens. */
  tenantIds: readonly string[];
  /** Count what would be removed; change nothing. */
  dryRun?: boolean;
  /** Ignore the 20-hour interval (the command line). Never skips the safety checks. */
  force?: boolean;
  now?: Date;
}

/** Why this business must not be reset, or null when it may be. Reads only. */
async function refusalFor(tenantId: string): Promise<string | null> {
  const tenant = await Tenant.findById(tenantId).select('demo status slug').lean();
  if (!tenant) return 'not found';
  if (!tenant.demo) return 'not marked demo in the database';
  if (tenant.status !== 'active') return `status is ${tenant.status}`;
  const def = DEMO_BUSINESSES.find((d) => d.slug === tenant.slug);
  if (!def) return 'slug is not a demo business';
  const users = await runWithTenant({ tenantId, userId: null, role: 'system' }, () =>
    User.find().select('email').lean(),
  );
  if (users.length === 0) return 'has no users';
  if (users.some((u) => !isDemoEmail(u.email))) return 'has a user without a demo address';
  return null;
}

/** The two calls the reset makes on a tenant-owned model (always inside its tenant scope). */
interface Clearable {
  countDocuments(): PromiseLike<number>;
  deleteMany(filter: Record<string, never>): PromiseLike<{ deletedCount: number }>;
}

/** Tenant-owned collections the reset empties (the audit log is kept). */
const RESET_MODELS: Record<string, Clearable> = {
  leads: Lead,
  activities: Activity,
  followUps: FollowUp,
  imports: Import,
  importRowIssues: ImportRowIssue,
  importFileChunks: ImportFileChunk,
  notifications: Notification,
  sessions: Session,
  invites: Invite,
  passwordResets: PasswordReset,
  emailVerifications: EmailVerification,
};

async function countRemovable(): Promise<Record<string, number>> {
  const entries = await Promise.all(
    Object.entries(RESET_MODELS).map(
      async ([name, model]) => [name, await model.countDocuments()] as const,
    ),
  );
  return Object.fromEntries(entries);
}

/** Empties the business and puts the demo data back. Runs inside its tenant scope. */
async function rebuild(
  tenantId: string,
  def: DemoBusinessDef,
): Promise<{
  removed: Record<string, number>;
  leads: number;
}> {
  // Sessions first: every demo sign-in ends (and, through M1, its access tokens with it).
  const removed: Record<string, number> = {
    sessions: (await Session.deleteMany({})).deletedCount,
  };
  for (const [name, model] of Object.entries(RESET_MODELS)) {
    if (name !== 'sessions') removed[name] = (await model.deleteMany({})).deletedCount;
  }

  // Seeded people back to their seeded state. Passwords stay (they are published).
  for (const user of def.users) {
    await User.updateOne(
      { email: user.email },
      {
        $set: {
          name: user.name,
          role: user.role,
          status: 'active',
          availability: 'available',
          phone: null,
          leadCap: null,
          mustChangePassword: false,
          emailVerified: true,
          failedLogins: 0,
          lockUntil: null,
          'emailPrefs.followUpReminders': true,
          'emailPrefs.dailyDigest': true,
        },
      },
    );
  }

  const agents = await User.find({
    role: 'agent',
    email: { $in: def.users.map((u) => u.email) },
  }).sort({ email: 1 });
  const admin = await User.findOne({ role: 'admin', email: def.users[0]?.email });
  const leads = await seedDemoLeads({
    agentIds: agents.map((a) => a._id),
    adminId: admin?._id ?? null,
    phonePrefix: def.phonePrefix,
    emailDomain: `${def.slug}.leads.${DEMO_EMAIL_DOMAIN}`,
  });

  // Settings back to their defaults, counters to the seeded data.
  const defaults = new Tenant({ name: def.name, slug: def.slug }).toObject();
  await Tenant.updateOne(
    { _id: tenantId, demo: true },
    {
      $set: {
        name: def.name,
        settings: defaults.settings,
        rrPointer: null,
        'usage.agents': agents.length,
        'usage.leads': leads,
      },
    },
  );
  return { removed, leads };
}

/**
 * Resets every listed demo business that passes the safety checks and is due. Never throws for
 * one business: each outcome is returned (and logged by the callers), so one bad entry can't
 * block the others.
 */
export async function resetDemoTenants(options: DemoResetOptions): Promise<DemoResetOutcome[]> {
  const now = new Date((options.now ?? new Date()).getTime());
  const outcomes: DemoResetOutcome[] = [];
  for (const tenantId of options.tenantIds) {
    try {
      const refusal = await withoutTenantScope('demo reset: safety check', () =>
        refusalFor(tenantId),
      );
      if (refusal !== null) {
        outcomes.push({ tenantId, result: 'refused', reason: refusal });
        continue;
      }
      const slug = (await Tenant.findById(tenantId).select('slug').lean())?.slug;
      const def = DEMO_BUSINESSES.find((d) => d.slug === slug);
      if (!def) {
        outcomes.push({ tenantId, result: 'refused', reason: 'slug is not a demo business' });
        continue;
      }
      const ctx = { tenantId, userId: null, role: 'system' as const };

      if (options.dryRun === true) {
        const removed = await runWithTenant(ctx, countRemovable);
        outcomes.push({ tenantId, result: 'would-reset', removed });
        continue;
      }

      // The claim: only one server (or run) resets a business within the interval.
      const due =
        options.force === true
          ? {}
          : {
              $or: [
                { demoResetAt: null },
                { demoResetAt: { $lte: new Date(now.getTime() - DEMO_RESET_INTERVAL_MS) } },
              ],
            };
      const claimed = await Tenant.findOneAndUpdate(
        { _id: tenantId, demo: true, status: 'active', ...due },
        { $set: { demoResetAt: now } },
        { projection: { _id: 1, demoResetAt: 1 } },
      ).lean();
      if (!claimed) {
        outcomes.push({ tenantId, result: 'not-due' });
        continue;
      }

      try {
        const { removed, leads } = await runWithTenant(ctx, () => rebuild(tenantId, def));
        await runWithTenant(ctx, () =>
          AuditLog.create({
            actorType: 'system',
            action: 'demo.reset',
            target: { type: 'tenant', id: tenantId },
            meta: { removed, leads },
          }),
        );
        outcomes.push({ tenantId, result: 'reset', leads, removed });
      } catch (error) {
        // Release the claim so the next run tries again instead of waiting a day.
        await Tenant.updateOne(
          // Only our own claim (`now` is a plain Date; the rule misreads Mongoose's filter type).
          // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
          { _id: tenantId, demoResetAt: now },
          {
            $set: {
              demoResetAt: claimed.demoResetAt instanceof Date ? claimed.demoResetAt : null,
            },
          },
        );
        throw error;
      }
    } catch (error) {
      logger.error('Demo reset failed', {
        tenantId,
        errorName: error instanceof Error ? error.name : typeof error,
      });
      outcomes.push({ tenantId, result: 'refused', reason: 'failed (see logs)' });
    }
  }
  return outcomes;
}

/** Logs a reset's outcomes: ids, results and counts only. */
export function logDemoResetOutcomes(outcomes: readonly DemoResetOutcome[]): void {
  for (const outcome of outcomes) {
    if (outcome.result === 'refused') logger.warn('Demo reset refused', outcome);
    else if (outcome.result !== 'not-due') logger.info('Demo reset', outcome);
  }
}

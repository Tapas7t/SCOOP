// Creates the three public demo businesses (C8) for `npm run db:seed-demo`. Production-safe:
// it touches only the demo slugs and @demo.invalid users, refuses to adopt a business it didn't
// create, and gives every published login a freshly generated password (never the development
// password). Unpublished demo agents get a random password nobody is told.
//
// Re-running rotates the published passwords and signs every demo session out.
import { randomBytes } from 'node:crypto';
import { runWithTenant, withoutTenantScope } from '../../db/tenantContext.js';
import { hashPassword } from '../auth/password.js';
import { Session } from '../auth/session.model.js';
import { Lead } from '../leads/lead.model.js';
import { Tenant } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import { seedDemoLeads } from './demoLeads.js';
import { DEMO_EMAIL_DOMAIN } from './demoPolicy.js';
import { DEMO_BUSINESSES, generateDemoPassword } from './demoReset.js';

export interface DemoCredential {
  business: string;
  role: 'admin' | 'agent';
  email: string;
  password: string;
}

export interface DemoSeedResult {
  tenantIds: string[];
  credentials: DemoCredential[];
}

export class DemoSeedRefused extends Error {
  override readonly name = 'DemoSeedRefused';
}

export async function seedDemoBusinesses(): Promise<DemoSeedResult> {
  const tenantIds: string[] = [];
  const credentials: DemoCredential[] = [];

  // Every check first, for all three businesses: a refusal must leave everything unchanged.
  for (const def of DEMO_BUSINESSES) {
    const existing = await Tenant.findOne({ slug: def.slug }).select('demo').lean();
    if (existing && !existing.demo) {
      throw new DemoSeedRefused(`A business with slug ${def.slug} exists and is not a demo`);
    }
    // A demo address that belongs to some other business would be adopted: refuse instead.
    const elsewhere = await withoutTenantScope('demo seed: address check', () =>
      User.findOne({
        email: { $in: def.users.map((u) => u.email) },
        ...(existing ? { tenantId: { $ne: existing._id } } : {}),
      })
        .select('_id')
        .lean(),
    );
    if (elsewhere) {
      throw new DemoSeedRefused(`A ${DEMO_EMAIL_DOMAIN} user exists outside ${def.slug}`);
    }
  }

  for (const def of DEMO_BUSINESSES) {
    await Tenant.updateOne(
      { slug: def.slug },
      {
        $setOnInsert: { name: def.name, slug: def.slug },
        $set: { demo: true, status: 'active' },
      },
      { upsert: true, runValidators: true },
    );
    const tenant = await Tenant.findOne({ slug: def.slug, demo: true }).orFail();
    const tenantId = tenant._id.toString();
    tenantIds.push(tenantId);

    await runWithTenant({ tenantId, userId: null, role: 'system' }, async () => {
      for (const user of def.users) {
        const password = user.published
          ? generateDemoPassword()
          : randomBytes(24).toString('base64url');
        await User.updateOne(
          { email: user.email },
          {
            $setOnInsert: { email: user.email },
            $set: {
              name: user.name,
              role: user.role,
              status: 'active',
              availability: 'available',
              emailVerified: true,
              mustChangePassword: false,
              failedLogins: 0,
              lockUntil: null,
              passwordHash: await hashPassword(password),
            },
          },
          { upsert: true, runValidators: true },
        );
        if (user.published) {
          credentials.push({
            business: def.name,
            role: user.role === 'admin' ? 'admin' : 'agent',
            email: user.email,
            password,
          });
        }
      }
      // New passwords: every earlier demo sign-in ends.
      await Session.deleteMany({});

      const agents = await User.find({ role: 'agent' }).sort({ email: 1 });
      const admin = await User.findOne({ role: 'admin' });
      await seedDemoLeads({
        agentIds: agents.map((a) => a._id),
        adminId: admin?._id ?? null,
        phonePrefix: def.phonePrefix,
        emailDomain: `${def.slug}.leads.${DEMO_EMAIL_DOMAIN}`,
      });
      const leads = await Lead.countDocuments({ isDeleted: false });
      await Tenant.updateOne(
        { _id: tenantId },
        { $set: { 'usage.agents': agents.length, 'usage.leads': leads } },
      );
    });
  }
  return { tenantIds, credentials };
}

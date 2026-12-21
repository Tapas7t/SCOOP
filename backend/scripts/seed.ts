// `npm run db:seed`: demo data for development. Idempotent (upserts by slug / email), so it is
// safe to run any number of times. Refuses to run when NODE_ENV=production.
//
// Passwords: every demo user gets the known dev password below (Argon2id-hashed in the database).
// It is printed only when NODE_ENV=development. The demo platform owner gets it too; real
// platform owners are created with `npm run platform:create-admin` (hidden prompt). Users seeded before auth existed (placeholder
// hash) are upgraded; a demo user whose password was changed since is left alone.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { connectDatabase, describeDbError, disconnectDatabase } from '../src/config/db.js';
import { formatEnvProblems, parseEnv } from '../src/config/envSchema.js';
import { runWithTenant } from '../src/db/tenantContext.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { PlatformAdmin } from '../src/modules/platform/platformAdmin.model.js';
import { Tenant } from '../src/modules/tenants/tenant.model.js';
import { User } from '../src/modules/users/user.model.js';
import { Lead } from '../src/modules/leads/lead.model.js';
import { Activity } from '../src/modules/leads/activity.model.js';
import { seedDemoLeads } from '../src/modules/demo/demoLeads.js';
import type { UserRole } from '../src/modules/users/user.roles.js';
import { configureLogger } from '../src/utils/logger.js';

/** Dev-only demo password. The seed refuses to run in production. */
const DEV_PASSWORD = 'scoop-dev-password';
/** Written by the Step 0.4 seed; replaced with the dev password hash on the next run. */
const LEGACY_PLACEHOLDER_HASH = '!seed-placeholder:not-a-bcrypt-hash:login-disabled';

interface SeedUser {
  name: string;
  email: string;
  role: UserRole;
}

/** Demo platform owner (logs in at /platform/login). */
const DEMO_PLATFORM_OWNER = { name: 'Demo Owner', email: 'owner@scoop.example' };

const DEMO_TENANTS: { name: string; slug: string; phonePrefix: string; users: SeedUser[] }[] = [
  {
    name: 'Acme Realty',
    slug: 'acme-realty',
    phonePrefix: '810',
    users: [
      { name: 'Asha Mehta', email: 'admin@acme-realty.example', role: 'admin' },
      { name: 'Rahul Verma', email: 'rahul@acme-realty.example', role: 'agent' },
      { name: 'Priya Nair', email: 'priya@acme-realty.example', role: 'agent' },
      { name: 'Imran Shaikh', email: 'imran@acme-realty.example', role: 'agent' },
    ],
  },
  {
    name: 'Bright Coaching',
    slug: 'bright-coaching',
    phonePrefix: '820',
    users: [
      { name: 'Kavya Iyer', email: 'admin@bright-coaching.example', role: 'admin' },
      { name: 'Arjun Das', email: 'arjun@bright-coaching.example', role: 'agent' },
      { name: 'Neha Kapoor', email: 'neha@bright-coaching.example', role: 'agent' },
      { name: 'Vikram Rao', email: 'vikram@bright-coaching.example', role: 'agent' },
    ],
  },
];

const envPath = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envPath)) process.loadEnvFile(envPath);

const parsed = parseEnv(process.env);
if (!parsed.success) {
  console.log(
    ['Seed aborted: invalid environment', ...formatEnvProblems(parsed.problems)].join('\n'),
  );
  process.exit(1);
}
const env = parsed.env;

if (env.NODE_ENV === 'production' || process.env.NODE_ENV === 'production') {
  console.log('Seed refused: NODE_ENV=production. Demo data is for development only.');
  process.exit(1);
}

configureLogger({ nodeEnv: env.NODE_ENV, level: 'warn' }); // Keep the output to the summary below.

try {
  await connectDatabase({ uri: env.MONGODB_URI, dnsServers: env.DNS_SERVERS });
  // Build indexes (unique slug / email) before upserting, so a re-run can't create duplicates.
  await Promise.all([
    Tenant.init(),
    User.init(),
    PlatformAdmin.init(),
    Lead.init(),
    Activity.init(),
  ]);
  const devPasswordHash = await hashPassword(DEV_PASSWORD);

  for (const demo of DEMO_TENANTS) {
    const tenantResult = await Tenant.updateOne(
      { slug: demo.slug },
      { $setOnInsert: { name: demo.name, slug: demo.slug } },
      { upsert: true, runValidators: true },
    );
    const tenant = await Tenant.findOne({ slug: demo.slug }).orFail();

    let createdUsers = 0;
    let createdLeads = 0;
    await runWithTenant(
      { tenantId: tenant._id.toString(), userId: null, role: 'system' },
      async () => {
        for (const user of demo.users) {
          const result = await User.updateOne(
            { email: user.email },
            {
              $setOnInsert: {
                name: user.name,
                email: user.email,
                role: user.role,
                status: 'active',
                availability: 'available',
                passwordHash: devPasswordHash,
              },
            },
            { upsert: true, runValidators: true },
          );
          createdUsers += result.upsertedCount;
        }
        await User.updateMany(
          { email: { $in: demo.users.map((u) => u.email) }, passwordHash: LEGACY_PLACEHOLDER_HASH },
          { $set: { passwordHash: devPasswordHash } },
        );
        const agents = await User.find({
          role: 'agent',
          status: 'active',
          email: { $in: demo.users.map((u) => u.email) },
        }).sort({ email: 1 });
        const admin = await User.findOne({
          role: 'admin',
          email: { $in: demo.users.map((u) => u.email) },
        });
        createdLeads = await seedDemoLeads({
          agentIds: agents.map((a) => a._id),
          adminId: admin?._id ?? null,
          phonePrefix: demo.phonePrefix,
          emailDomain: `${demo.slug}-leads.example`,
        });
        const [agentCount, leadCount] = await Promise.all([
          User.countDocuments({ role: 'agent' }),
          Lead.countDocuments({ isDeleted: false }),
        ]);
        await Tenant.updateOne(
          { _id: tenant._id },
          { $set: { 'usage.agents': agentCount, 'usage.leads': leadCount } },
        );
      },
    );

    const tenantState = tenantResult.upsertedCount > 0 ? 'created' : 'already existed';
    console.log(
      `${demo.name}: tenant ${tenantState}; users created ${String(createdUsers)}, ` +
        `already present ${String(demo.users.length - createdUsers)}; ` +
        (createdLeads > 0
          ? `demo leads created ${String(createdLeads)}`
          : 'demo leads already present'),
    );
  }
  const ownerResult = await PlatformAdmin.updateOne(
    { email: DEMO_PLATFORM_OWNER.email },
    { $setOnInsert: { ...DEMO_PLATFORM_OWNER, passwordHash: devPasswordHash } },
    { upsert: true, runValidators: true },
  );
  console.log(`Platform owner: ${ownerResult.upsertedCount > 0 ? 'created' : 'already existed'}`);

  console.log('Seed complete.');
  if (env.NODE_ENV === 'development') {
    console.log(`\nDev password for every demo user: ${DEV_PASSWORD}`);
    console.log(`  Platform owner (/platform/login):\n    owner  ${DEMO_PLATFORM_OWNER.email}`);
    console.log('  Businesses (/login):');
    for (const demo of DEMO_TENANTS) {
      console.log(`    ${demo.name}:`);
      for (const user of demo.users) console.log(`      ${user.role.padEnd(5)}  ${user.email}`);
    }
  }
} catch (error) {
  console.log('Seed failed:', JSON.stringify(describeDbError(error)));
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}

// `npm run db:seed-demo -- --yes`: creates (or refreshes) the three public demo businesses
// (zero-cost deployment, C8). Unlike `db:seed`, it may run against production: it touches only
// the demo slugs and @demo.invalid users, and refuses to adopt anything else.
//
// Every run generates NEW passwords for the three published admin/agent pairs and signs every
// demo session out. The passwords are printed once, here, because they are meant to be
// published on the landing page. Nothing else is printed: no connection string, no hashes.
// Afterwards set DEMO_TENANT_IDS on the API to the ids printed below.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { connectDatabase, describeDbError, disconnectDatabase } from '../src/config/db.js';
import { formatEnvProblems, parseEnv } from '../src/config/envSchema.js';
import { DemoSeedRefused, seedDemoBusinesses } from '../src/modules/demo/demoSeed.js';
import { configureLogger } from '../src/utils/logger.js';

if (!process.argv.includes('--yes')) {
  console.log(
    'This creates the public demo businesses and prints NEW demo passwords.\n' +
      'Run it again with --yes to continue:  npm run db:seed-demo -- --yes',
  );
  process.exit(1);
}

const envPath = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envPath)) process.loadEnvFile(envPath);
const parsed = parseEnv(process.env);
if (!parsed.success) {
  console.log(['Aborted: invalid environment', ...formatEnvProblems(parsed.problems)].join('\n'));
  process.exit(1);
}
configureLogger({ nodeEnv: parsed.env.NODE_ENV, level: 'warn' });

try {
  await connectDatabase({ uri: parsed.env.MONGODB_URI, dnsServers: parsed.env.DNS_SERVERS });
  console.log(`Database: ${mongoose.connection.name}`);
  const { tenantIds, credentials } = await seedDemoBusinesses();
  console.log('\nDemo businesses ready. Published logins (new passwords):');
  for (const c of credentials) {
    console.log(`  ${c.business.padEnd(15)} ${c.role.padEnd(5)}  ${c.email}  ${c.password}`);
  }
  console.log(`\nSet on the API:  DEMO_TENANT_IDS=${tenantIds.join(',')}`);
} catch (error) {
  if (error instanceof DemoSeedRefused) console.log(`Refused: ${error.message}`);
  else console.log('Demo seed failed:', JSON.stringify(describeDbError(error)));
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}

// `npm run db:migrate-lead-indexes`: builds the database's duplicate-lead guard (lead.model.ts):
// one live lead per phone number and one per email in each business (live_phone_unique,
// live_email_unique). The API builds them too when it starts, and in production refuses to
// run without them; MongoDB can't build them while duplicates exist.
//
// 1. Read-only: counts live leads that share a phone or email within a business. Prints counts
//    only, never the numbers, addresses or business names. If there are any, stops: merge or
//    delete those leads in the app, then run this again.
// 2. Otherwise builds the indexes and checks they exist. Safe to run more than once.
//
// `npm run db:migrate-lead-indexes -- --check` does step 1 and lists missing indexes. It is
// read-only: automatic index builds and collection creation are switched off before connecting
// (Mongoose would otherwise do both on connect), so it creates no collection and no index.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { connectDatabase, describeDbError, disconnectDatabase } from '../src/config/db.js';
import { formatEnvProblems, parseEnv } from '../src/config/envSchema.js';
import { withoutTenantScope } from '../src/db/tenantContext.js';
import {
  disableAutomaticIndexBuilds,
  migrateLeadIndexes,
} from '../src/modules/leads/leadIndexes.js';
import { configureLogger } from '../src/utils/logger.js';

const envPath = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envPath)) process.loadEnvFile(envPath);

const parsed = parseEnv(process.env);
if (!parsed.success) {
  console.log(
    ['Migration aborted: invalid environment', ...formatEnvProblems(parsed.problems)].join('\n'),
  );
  process.exit(1);
}
const env = parsed.env;
configureLogger({ nodeEnv: env.NODE_ENV, level: 'warn' });

const checkOnly = process.argv.includes('--check');

try {
  disableAutomaticIndexBuilds(); // before connecting: see the note at the top
  await connectDatabase({ uri: env.MONGODB_URI, dnsServers: env.DNS_SERVERS });
  const outcome = await withoutTenantScope(
    'migration: unique live lead phone/email (every tenant)',
    () => migrateLeadIndexes({ checkOnly }),
  );
  for (const line of outcome.lines) console.log(line);
  if (!outcome.ok) process.exitCode = 1;
} catch (error) {
  console.log('Migration failed:', JSON.stringify(describeDbError(error)));
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}

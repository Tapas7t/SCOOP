// `npm run db:migrate-user-indexes`: one-off migration for login by phone (PRD AUTH-11, TEAM-6).
// Users used to need an email (plain unique index `email_1`). Now email is optional and phone is
// unique across Scoop, each with a partial unique index (email_unique, phone_unique).
//
// 1. Stops if two users share a phone number (prints how many numbers, never the numbers).
// 2. Drops the old email_1 index, then creates the new indexes.
// Safe to run more than once. Prints counts only.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { connectDatabase, describeDbError, disconnectDatabase } from '../src/config/db.js';
import { formatEnvProblems, parseEnv } from '../src/config/envSchema.js';
import { withoutTenantScope } from '../src/db/tenantContext.js';
import { User } from '../src/modules/users/user.model.js';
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

try {
  await connectDatabase({ uri: env.MONGODB_URI, dnsServers: env.DNS_SERVERS });
  await withoutTenantScope('migration: user email/phone indexes (every tenant)', async () => {
    const shared = await User.aggregate<{ count: number }>([
      { $match: { phone: { $type: 'string' } } },
      { $group: { _id: '$phone', users: { $sum: 1 } } },
      { $match: { users: { $gt: 1 } } },
      { $count: 'count' },
    ]);
    const sharedPhones = shared[0]?.count ?? 0;
    if (sharedPhones > 0) {
      console.log(
        `Migration stopped: ${String(sharedPhones)} phone number(s) belong to more than one user. ` +
          'Give each user their own number (Team → edit member), then run this again.',
      );
      process.exitCode = 1;
      return;
    }
    const existing = await User.collection.indexes();
    if (existing.some((index) => index.name === 'email_1')) {
      await User.collection.dropIndex('email_1');
      console.log('Dropped the old email_1 index.');
    }
    await User.createIndexes();
    console.log('User indexes are up to date (email_unique, phone_unique).');
  });
} catch (error) {
  console.log('Migration failed:', JSON.stringify(describeDbError(error)));
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}

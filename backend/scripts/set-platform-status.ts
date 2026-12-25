// `npm run platform:set-status -- --email you@example.com --status deactivated|active`
// Deactivates a platform owner (they lose access at once and can't sign in) or lets them back
// in. Run on the server, by someone with database access.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { connectDatabase, describeDbError, disconnectDatabase } from '../src/config/db.js';
import { formatEnvProblems, parseEnv } from '../src/config/envSchema.js';
import { emailSchema } from '../src/modules/auth/auth.schemas.js';
import { setPlatformAdminStatus } from '../src/modules/platform/platform.service.js';
import { PLATFORM_ADMIN_STATUSES } from '../src/modules/platform/platformAdmin.model.js';
import { AppError } from '../src/utils/AppError.js';
import { configureLogger } from '../src/utils/logger.js';

const { values } = parseArgs({
  options: { email: { type: 'string' }, status: { type: 'string' } },
  strict: true,
});
const email = emailSchema.safeParse(values.email);
const status = PLATFORM_ADMIN_STATUSES.find((s) => s === values.status);
if (!email.success || status === undefined) {
  console.log(
    'Usage: npm run platform:set-status -- --email you@example.com --status deactivated|active',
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
  const { changed } = await setPlatformAdminStatus(email.data, status);
  console.log(changed ? `${email.data} is now ${status}.` : `${email.data} was already ${status}.`);
} catch (error) {
  if (error instanceof AppError) console.log(`Not changed: ${error.message}`);
  else console.log('Failed:', JSON.stringify(describeDbError(error)));
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}

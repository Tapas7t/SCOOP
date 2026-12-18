// `npm run platform:reset-mfa -- --email you@example.com`
// Gives a platform owner a new authenticator key (lost phone, or an account created before MFA
// was required). Run on the server, by someone with database access. The old key stops working.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { connectDatabase, describeDbError, disconnectDatabase } from '../src/config/db.js';
import { formatEnvProblems, parseEnv } from '../src/config/envSchema.js';
import { emailSchema } from '../src/modules/auth/auth.schemas.js';
import { resetPlatformMfa } from '../src/modules/platform/platform.service.js';
import { AppError } from '../src/utils/AppError.js';
import { configureLogger } from '../src/utils/logger.js';
import { printMfaSetup } from './mfaSetup.js';

const { values } = parseArgs({ options: { email: { type: 'string' } }, strict: true });
const email = emailSchema.safeParse(values.email);
if (!email.success) {
  console.log('Usage: npm run platform:reset-mfa -- --email you@example.com');
  process.exit(1);
}
if (!process.stdout.isTTY) {
  console.log('Run this in an interactive terminal: the new key is shown on screen only.');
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
  const secret = await resetPlatformMfa(email.data, parsed.env.ENCRYPTION_KEY);
  console.log(`New authenticator key set for ${email.data}.`);
  printMfaSetup(secret, email.data);
} catch (error) {
  if (error instanceof AppError) console.log(`Not changed: ${error.message}`);
  else console.log('Failed:', JSON.stringify(describeDbError(error)));
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}

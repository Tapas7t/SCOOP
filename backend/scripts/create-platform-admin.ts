// `npm run platform:create-admin -- --email you@example.com [--name "Your Name"]`
// Creates a platform owner account. The password is typed at a hidden prompt (twice); it is
// never accepted from arguments, environment variables or piped input. Two-factor sign-in is
// required (PRD §8): the script shows the authenticator setup key ONCE, in this terminal only.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { connectDatabase, describeDbError, disconnectDatabase } from '../src/config/db.js';
import { formatEnvProblems, parseEnv } from '../src/config/envSchema.js';
import { emailSchema, nameSchema } from '../src/modules/auth/auth.schemas.js';
import { platformPasswordSchema } from '../src/modules/platform/platform.schemas.js';
import { createPlatformAdmin } from '../src/modules/platform/platform.service.js';
import { printMfaSetup } from './mfaSetup.js';
import { AppError } from '../src/utils/AppError.js';
import { configureLogger } from '../src/utils/logger.js';

function fail(message: string): never {
  console.log(message);
  process.exit(1);
}

/** Reads one line from the terminal without echoing it. */
function promptHidden(question: string): Promise<string> {
  const { stdin, stdout } = process;
  return new Promise((resolve, reject) => {
    let value = '';
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') {
          cleanup();
          stdout.write('\n');
          resolve(value);
          return;
        }
        if (char === '\u0003') {
          // Ctrl+C
          cleanup();
          stdout.write('\n');
          reject(new Error('Cancelled'));
          return;
        }
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else value += char;
      }
    };
    const cleanup = () => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
    };
    stdin.on('data', onData);
  });
}

const { values } = parseArgs({
  options: { email: { type: 'string' }, name: { type: 'string' } },
  strict: true,
});

const email = emailSchema.safeParse(values.email);
if (!email.success) {
  fail('Usage: npm run platform:create-admin -- --email you@example.com [--name "Your Name"]');
}
const name = nameSchema.safeParse(values.name ?? 'Platform Owner');
if (!name.success) fail('--name must be 1-100 characters');

if (!process.stdin.isTTY) {
  fail('Run this in an interactive terminal: the password is read from a hidden prompt only.');
}

const envPath = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envPath)) process.loadEnvFile(envPath);
const parsed = parseEnv(process.env);
if (!parsed.success) {
  fail(['Aborted: invalid environment', ...formatEnvProblems(parsed.problems)].join('\n'));
}
const env = parsed.env;
configureLogger({ nodeEnv: env.NODE_ENV, level: 'warn' });

let password: string;
try {
  password = await promptHidden('Password (12+ characters): ');
  const check = platformPasswordSchema.safeParse(password);
  if (!check.success) fail(`Password rejected: ${check.error.issues[0]?.message ?? 'invalid'}`);
  if ((await promptHidden('Repeat password: ')) !== password) fail('Passwords do not match.');
} catch {
  fail('Cancelled.');
}

try {
  await connectDatabase({ uri: env.MONGODB_URI, dnsServers: env.DNS_SERVERS });
  const { admin, mfaSecret } = await createPlatformAdmin({
    email: email.data,
    name: name.data,
    password,
    encryptionKey: env.ENCRYPTION_KEY,
  });
  console.log(`Platform admin created: ${admin.email}`);
  printMfaSetup(mfaSecret, admin.email);
} catch (error) {
  if (error instanceof AppError) console.log(`Not created: ${error.message}`);
  else console.log('Failed:', JSON.stringify(describeDbError(error)));
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}

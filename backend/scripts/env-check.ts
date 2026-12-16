// `npm run env:check`: validates backend/.env against the env schema.
// Prints ONLY variable names and the rule they break, never any value.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { formatEnvProblems, parseEnv } from '../src/config/envSchema.js';

const envPath = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
} else {
  console.log('Note: backend/.env not found; checking the current process environment only.');
}

const result = parseEnv(process.env);
if (result.success) {
  console.log('ENV OK');
} else {
  console.log(`ENV INVALID: ${String(result.problems.length)} problem(s)`);
  console.log(formatEnvProblems(result.problems).join('\n'));
  process.exitCode = 1;
}

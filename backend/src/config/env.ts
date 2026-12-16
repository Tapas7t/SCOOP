// Validated environment. Importing this module validates process.env once and
// exits the process on bad config. Errors name the variable, never its value.
// .env is loaded by the npm scripts (node/tsx --env-file-if-exists=.env), not here.
import { formatEnvProblems, parseEnv } from './envSchema.js';

function loadEnvOrExit() {
  const result = parseEnv(process.env);
  if (!result.success) {
    console.error(
      ['❌ Invalid environment configuration:', ...formatEnvProblems(result.problems)].join('\n'),
    );
    process.exit(1);
  }
  return result.env;
}

export const env = loadEnvOrExit();
export type { Env } from './envSchema.js';

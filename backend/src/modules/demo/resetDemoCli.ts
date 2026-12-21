// `npm run db:reset-demo` (scripts/reset-demo.ts): the manual demo reset (C8). Kept here, with
// everything it touches passed in, so the confirmation rule is tested without a database.
//
//   --dry-run   what would be removed, per demo business; changes nothing (no --yes needed)
//   --yes       actually reset the demo businesses in DEMO_TENANT_IDS that are due
//   --force     with --yes: ignore the 20-hour interval
//
// Without --yes (and without --dry-run) it explains the command and exits before reading the
// environment or connecting to any database. The reset's own safety checks always apply.
import type { DemoResetOptions, DemoResetOutcome } from './demoReset.js';

export const RESET_CONFIRM_FLAG = '--yes';

export interface ResetDemoCliDeps {
  /** Reads and validates the environment: the demo ids, or the problems found. */
  loadEnv: () => { tenantIds: readonly string[] } | { problems: readonly string[] };
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  reset: (options: DemoResetOptions) => Promise<DemoResetOutcome[]>;
  print: (line: string) => void;
  /** Turns a database error into printable fields (never a connection string). */
  describeError: (error: unknown) => unknown;
}

/** Runs the command; resolves to its exit code. */
export async function runResetDemoCli(
  argv: readonly string[],
  deps: ResetDemoCliDeps,
): Promise<number> {
  const dryRun = argv.includes('--dry-run');
  const confirmed = argv.includes(RESET_CONFIRM_FLAG);
  const force = argv.includes('--force');

  if (!dryRun && !confirmed) {
    deps.print(
      [
        'This resets the demo businesses listed in DEMO_TENANT_IDS: it deletes their leads,',
        'follow-ups, imports and notifications, signs every demo visitor out and reseeds them.',
        'Nothing was changed.',
        '',
        'See what it would remove:   npm run db:reset-demo -- --dry-run',
        'Reset the ones that are due: npm run db:reset-demo -- --yes',
        'Reset now, whatever is due: npm run db:reset-demo -- --yes --force',
      ].join('\n'),
    );
    return 1;
  }

  const env = deps.loadEnv();
  if ('problems' in env) {
    deps.print(['Aborted: invalid environment', ...env.problems].join('\n'));
    return 1;
  }
  if (env.tenantIds.length === 0) {
    deps.print('DEMO_TENANT_IDS is not set: nothing to reset.');
    return 0;
  }

  let exitCode = 0;
  try {
    await deps.connect();
    const outcomes = await deps.reset({ tenantIds: env.tenantIds, dryRun, force });
    for (const outcome of outcomes) deps.print(JSON.stringify(outcome));
    if (outcomes.some((o) => o.result === 'refused')) exitCode = 1;
  } catch (error) {
    deps.print(`Demo reset failed: ${JSON.stringify(deps.describeError(error))}`);
    exitCode = 1;
  } finally {
    await deps.disconnect();
  }
  return exitCode;
}

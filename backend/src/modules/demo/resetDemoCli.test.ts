// `npm run db:reset-demo` needs --yes to change anything (C8). Without it the command explains
// itself and stops before reading the environment or connecting to any database.
import { describe, expect, it, vi } from 'vitest';
import type { DemoResetOptions, DemoResetOutcome } from './demoReset.js';
import { type ResetDemoCliDeps, runResetDemoCli } from './resetDemoCli.js';

const IDS = ['64b000000000000000000001', '64b000000000000000000002'];

function fakes(
  options: {
    env?: ReturnType<ResetDemoCliDeps['loadEnv']>;
    outcomes?: DemoResetOutcome[];
    resetError?: Error;
  } = {},
) {
  const lines: string[] = [];
  const deps = {
    loadEnv: vi.fn(() => options.env ?? { tenantIds: IDS }),
    connect: vi.fn(() => Promise.resolve()),
    disconnect: vi.fn(() => Promise.resolve()),
    reset: vi.fn<(o: DemoResetOptions) => Promise<DemoResetOutcome[]>>(() =>
      options.resetError
        ? Promise.reject(options.resetError)
        : Promise.resolve(
            options.outcomes ?? IDS.map((tenantId) => ({ tenantId, result: 'not-due' as const })),
          ),
    ),
    print: vi.fn((line: string) => {
      lines.push(line);
    }),
    describeError: vi.fn(() => ({ name: 'MongoServerError' })),
  } satisfies ResetDemoCliDeps;
  return { deps, output: () => lines.join('\n') };
}

describe('db:reset-demo without --yes', () => {
  it.each([[[]], [['--force']], [['--yes-please']], [['-y']]])(
    'args %j: explains the command and changes nothing, without reading .env or connecting',
    async (argv) => {
      const { deps, output } = fakes();
      expect(await runResetDemoCli(argv, deps)).toBe(1);
      expect(output()).toContain('Nothing was changed.');
      expect(output()).toContain('npm run db:reset-demo -- --yes');
      expect(output()).toContain('npm run db:reset-demo -- --dry-run');
      expect(deps.loadEnv).not.toHaveBeenCalled();
      expect(deps.connect).not.toHaveBeenCalled();
      expect(deps.reset).not.toHaveBeenCalled();
    },
  );
});

describe('db:reset-demo --yes', () => {
  it('resets the configured demo businesses that are due, then disconnects', async () => {
    const { deps, output } = fakes({
      outcomes: [
        { tenantId: IDS[0] ?? '', result: 'reset', leads: 40, removed: { leads: 3 } },
        { tenantId: IDS[1] ?? '', result: 'not-due' },
      ],
    });
    expect(await runResetDemoCli(['--yes'], deps)).toBe(0);
    expect(deps.reset).toHaveBeenCalledWith({ tenantIds: IDS, dryRun: false, force: false });
    expect(deps.connect).toHaveBeenCalledBefore(deps.reset);
    expect(deps.disconnect).toHaveBeenCalledOnce();
    expect(output()).toContain('"result":"reset"');
  });

  it('--yes --force ignores the 20-hour interval', async () => {
    const { deps } = fakes();
    await runResetDemoCli(['--yes', '--force'], deps);
    expect(deps.reset).toHaveBeenCalledWith({ tenantIds: IDS, dryRun: false, force: true });
  });

  it('exits 1 when a business was refused by the safety checks', async () => {
    const { deps } = fakes({
      outcomes: [{ tenantId: IDS[0] ?? '', result: 'refused', reason: 'not marked demo' }],
    });
    expect(await runResetDemoCli(['--yes'], deps)).toBe(1);
  });

  it('stops before connecting when no ids are configured or the environment is invalid', async () => {
    const none = fakes({ env: { tenantIds: [] } });
    expect(await runResetDemoCli(['--yes'], none.deps)).toBe(0);
    expect(none.output()).toContain('DEMO_TENANT_IDS is not set');
    const invalid = fakes({ env: { problems: ['  - MONGODB_URI (missing): required'] } });
    expect(await runResetDemoCli(['--yes'], invalid.deps)).toBe(1);
    for (const { deps } of [none, invalid]) {
      expect(deps.connect).not.toHaveBeenCalled();
      expect(deps.reset).not.toHaveBeenCalled();
    }
  });

  it('a failed reset exits 1 and still disconnects', async () => {
    const { deps, output } = fakes({ resetError: new Error('boom') });
    expect(await runResetDemoCli(['--yes'], deps)).toBe(1);
    expect(output()).toContain('Demo reset failed');
    expect(deps.disconnect).toHaveBeenCalledOnce();
  });
});

describe('db:reset-demo --dry-run', () => {
  it('needs no --yes because it changes nothing', async () => {
    const { deps } = fakes();
    expect(await runResetDemoCli(['--dry-run'], deps)).toBe(0);
    expect(deps.reset).toHaveBeenCalledWith({ tenantIds: IDS, dryRun: true, force: false });
  });
});

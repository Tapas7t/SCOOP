// inTransaction / afterCommit: retries on write conflicts, side effects exactly once and only
// after commit, rollback on failure, tenant context kept across retries.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Tenant } from '../modules/tenants/tenant.model.js';
import { makeTenant } from '../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../test/memoryMongo.js';
import { getTenantContext, runWithTenant } from './tenantContext.js';
import { afterCommit, inTransaction, supportsTransactions } from './transaction.js';

beforeAll(async () => {
  await startMemoryMongo();
}, 180_000);

afterAll(async () => {
  await stopMemoryMongo();
});

const revision = async (id: unknown) => (await Tenant.findById(id).orFail()).rrRevision;

describe('inTransaction', () => {
  it('runs on the test replica set with real transactions', async () => {
    expect(await supportsTransactions()).toBe(true);
  });

  it('retries the loser of a write conflict, and its side effects run once after commit', async () => {
    const tenant = await makeTenant('Conflict Co');
    const effects: string[] = [];
    const tenantsSeen: (string | undefined)[] = [];
    let attemptsB = 0;
    let wroteA!: () => void;
    const aHasWritten = new Promise<void>((resolve) => {
      wroteA = resolve;
    });

    const a = inTransaction(async () => {
      await Tenant.updateOne({ _id: tenant._id }, { $inc: { rrRevision: 1 } });
      await afterCommit(() => {
        effects.push('A');
      });
      wroteA();
      // Hold the write open until B has met it and been retried at least once.
      await vi.waitFor(
        () => {
          expect(attemptsB).toBeGreaterThanOrEqual(2);
        },
        { timeout: 20_000, interval: 5 },
      );
    });
    await aHasWritten;
    const b = runWithTenant({ tenantId: tenant.id, userId: null, role: 'system' }, () =>
      inTransaction(async () => {
        attemptsB += 1;
        tenantsSeen.push(getTenantContext()?.tenantId);
        await afterCommit(() => {
          effects.push('B');
        });
        await Tenant.updateOne({ _id: tenant._id }, { $inc: { rrRevision: 1 } });
      }),
    );
    await Promise.all([a, b]);

    expect(attemptsB).toBeGreaterThanOrEqual(2);
    // Both increments landed: no lost update.
    expect(await revision(tenant._id)).toBe(2);
    // Each side effect ran once, though B's callback ran (and queued it) several times.
    expect(effects.sort()).toEqual(['A', 'B']);
    // Every retried attempt still ran inside the caller's tenant context.
    expect(tenantsSeen.every((id) => id === tenant.id)).toBe(true);
  }, 30_000);

  it('rolls back on failure and never runs its side effects', async () => {
    const tenant = await makeTenant('Rollback Co');
    const effect = vi.fn();
    await expect(
      inTransaction(async () => {
        await Tenant.updateOne({ _id: tenant._id }, { $inc: { rrRevision: 1 } });
        await afterCommit(effect);
        throw new Error('step two failed');
      }),
    ).rejects.toThrow('step two failed');
    expect(effect).not.toHaveBeenCalled();
    expect(await revision(tenant._id)).toBe(0);
  });

  it('a nested call joins the outer transaction; its effects wait for the outer commit', async () => {
    const tenant = await makeTenant('Nested Co');
    const effect = vi.fn();
    await expect(
      inTransaction(async () => {
        await inTransaction(async () => {
          await Tenant.updateOne({ _id: tenant._id }, { $inc: { rrRevision: 1 } });
          await afterCommit(effect);
        });
        expect(effect).not.toHaveBeenCalled(); // inner "finished", outer not committed
        throw new Error('outer failed');
      }),
    ).rejects.toThrow('outer failed');
    // The inner write went with the outer rollback, and its effect never ran.
    expect(effect).not.toHaveBeenCalled();
    expect(await revision(tenant._id)).toBe(0);
  });

  it('afterCommit outside a transaction runs at once', async () => {
    const effect = vi.fn();
    await afterCommit(effect);
    expect(effect).toHaveBeenCalledTimes(1);
  });
});

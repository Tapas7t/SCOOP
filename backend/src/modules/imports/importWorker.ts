// The import queue. The queue is the imports collection itself: confirming an import marks it
// `queued`, and a worker claims the oldest one. One worker per server process, one import at a
// time (IMP-6).
//
//   - A claim is one atomic update, so two instances never take the same import.
//   - It holds a lease, renewed with every saved batch. If the server dies, the lease runs out
//     and any instance continues after the last saved batch.
//   - Each claim has a number that every batch checks inside its transaction, so a worker that
//     was only slow, and lost its lease, can't write next to the new one.
//   - On a normal shutdown (also a deploy) the import goes back to the queue at once.
//   - A problem such as a lost database connection puts it back in the queue with a growing
//     delay; after five runs in a row without one saved batch it is marked failed.
import type { UpdateQuery } from 'mongoose';
import { runWithTenant, withoutTenantScope } from '../../db/tenantContext.js';
import { AppError } from '../../utils/AppError.js';
import { logger } from '../../utils/logger.js';
import { Tenant } from '../tenants/tenant.model.js';
import { Import, type ImportAttrs, type ImportDocument } from './import.model.js';
import {
  announceProgress,
  ClaimLostError,
  failImport,
  heldBy,
  ImportInterruptedError,
  processImport,
} from './importProcessor.js';

export interface ImportWorkerOptions {
  /** How long a worker may go without saving a batch before another may take over. */
  leaseMs?: number;
  /** Waits before the 2nd, 3rd... run in a row that saved nothing. One more run than waits. */
  retryDelaysMs?: readonly number[];
}

const MINUTE_MS = 60_000;
const nameOf = (error: unknown) => (error instanceof Error ? error.name : typeof error);

export type ImportWorker = ReturnType<typeof createImportWorker>;

export function createImportWorker({
  leaseMs = 2 * MINUTE_MS,
  retryDelaysMs = [2_000, 15_000, MINUTE_MS, 5 * MINUTE_MS],
}: ImportWorkerOptions = {}) {
  let running: Promise<number> | null = null;
  let kicks = 0;
  let stopping = false;
  const timers = new Set<NodeJS.Timeout>();

  function claim(): Promise<ImportDocument | null> {
    const now = new Date();
    return withoutTenantScope('import queue', () =>
      Import.findOneAndUpdate(
        {
          fileChunks: { $gt: 0 },
          $or: [
            { status: 'queued', nextAttemptAt: null },
            // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- mongoose typings
            { status: 'queued', nextAttemptAt: { $lte: now } },
            // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- mongoose typings
            { status: 'processing', leaseUntil: { $lte: now } },
          ],
        },
        [
          {
            $set: {
              status: 'processing',
              startedAt: { $ifNull: ['$startedAt', now] },
              leaseUntil: new Date(now.getTime() + leaseMs),
              nextAttemptAt: null,
              claims: { $add: [{ $ifNull: ['$claims', 0] }, 1] },
              stalls: { $add: [{ $ifNull: ['$stalls', 0] }, 1] },
            },
          },
        ],
        { sort: { confirmedAt: 1, _id: 1 }, returnDocument: 'after', updatePipeline: true },
      ),
    );
  }

  /** Gives the import back to the queue (only while this claim still holds it). */
  async function release(imp: ImportDocument, set: UpdateQuery<ImportAttrs>['$set']) {
    await Import.updateOne(heldBy(imp), { $set: { status: 'queued', leaseUntil: null, ...set } });
    announceProgress(imp, 'queued', 0);
  }

  function wakeIn(ms: number): void {
    const timer = setTimeout(() => {
      timers.delete(timer);
      kick();
    }, ms);
    timer.unref();
    timers.add(timer);
  }

  async function handleProblem(imp: ImportDocument, error: unknown): Promise<void> {
    const importId = imp.id;
    if (error instanceof ClaimLostError) {
      logger.warn('Import is held by another worker now, or gone', { importId });
      return;
    }
    if (error instanceof ImportInterruptedError) {
      await release(imp, { stalls: 0 });
      logger.info('Import handed back at shutdown', { importId });
      return;
    }
    logger.error('Import run failed', { importId, errorName: nameOf(error) });
    if (error instanceof AppError) {
      await failImport(imp, error.message); // a rule said no: trying again can't help
      return;
    }
    const now = await Import.findOne(heldBy(imp)).select('stalls');
    if (now === null) return;
    const wait = retryDelaysMs[Math.max(now.stalls - 1, 0)];
    if (wait === undefined) {
      await failImport(
        imp,
        'Something went wrong while importing. Leads created so far were kept; upload the file again to finish (duplicates are detected).',
      );
      return;
    }
    await release(imp, { nextAttemptAt: new Date(Date.now() + wait) });
    wakeIn(wait);
  }

  async function work(imp: ImportDocument): Promise<void> {
    const tenantId = imp.tenantId.toString();
    const userId = (imp.confirmedBy ?? imp.uploadedBy).toString();
    await runWithTenant({ tenantId, userId, role: 'admin' }, async () => {
      try {
        const tenant = await Tenant.findById(tenantId).select('status');
        if (tenant?.status !== 'active') {
          throw new AppError(
            403,
            'FORBIDDEN',
            'The business is not active, so the import stopped.',
          );
        }
        // The server died during each of the last runs: don't let one file keep doing that.
        if (imp.stalls > retryDelaysMs.length + 1) throw new Error('too many unfinished runs');
        await processImport(imp, { leaseMs, stopping: () => stopping });
        logger.info('Import finished', { importId: imp.id });
      } catch (error) {
        await handleProblem(imp, error);
      }
    });
  }

  async function run(): Promise<number> {
    let handled = 0;
    try {
      for (;;) {
        const seen = kicks;
        const imp = stopping ? null : await claim();
        if (imp !== null) {
          await work(imp);
          handled += 1;
        } else if (kicks === seen || stopping) return handled;
      }
    } finally {
      running = null; // in the same step as the last look, so no kick falls in between
    }
  }

  /** Processes every import that is due; resolves when none is left. Safe to call any time. */
  function drain(): Promise<number> {
    kicks += 1;
    running ??= run();
    return running;
  }

  /** drain() in the background. If it fails, the minute job tries again. */
  function kick(): void {
    void drain().catch((error: unknown) => {
      logger.error('Import queue failed', { errorName: nameOf(error) });
    });
  }

  /** Stops after the batch in progress and gives an unfinished import back to the queue. */
  async function stop(): Promise<void> {
    stopping = true;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    await running?.catch(() => undefined);
  }

  return { drain, kick, stop };
}

/** This server's worker: imports.service.ts wakes it, server.ts runs it every minute. */
export const importWorker = createImportWorker();

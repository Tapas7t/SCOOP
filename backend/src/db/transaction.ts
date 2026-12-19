// Multi-document transactions for writes that must land together (a lead and its history, an
// assignment and its follow-ups, an import batch). MongoDB runs transactions only on a replica
// set or sharded cluster; Atlas is always one. Tests use a one-node replica set
// (test/memoryMongo.ts), so they run the transactional path too.
//
// With transactionAsyncLocalStorage on, every Mongoose query inside the callback joins the
// session automatically, so service code needs no `session` arguments. A nested call joins the
// outer transaction. Raw driver calls (Model.collection.*) do NOT join: keep them out.
//
// Side effects that must not happen if the transaction aborts (socket events, notifications)
// go through afterCommit(): they run once, after the outermost transaction commits.
//
// On a standalone mongod (local development only) transactions are unavailable: the callback
// runs without one and a warning is logged once. Production refuses to start without them
// (server.ts → assertTransactionSupport).
import { AsyncLocalStorage } from 'node:async_hooks';
import mongoose from 'mongoose';
import { logger } from '../utils/logger.js';

mongoose.set('transactionAsyncLocalStorage', true);

type Callback = () => unknown;
type MongoClient = ReturnType<typeof mongoose.connection.getClient>;
const commitQueue = new AsyncLocalStorage<Callback[]>();
const support = new WeakMap<MongoClient, Promise<boolean>>();
let warned = false;

/** True when the connected deployment can run transactions (replica set or sharded cluster). */
export function supportsTransactions(): Promise<boolean> {
  const client = mongoose.connection.getClient();
  let known = support.get(client);
  if (known === undefined) {
    known = client
      .db('admin')
      .command({ hello: 1 })
      .then((hello) => typeof hello.setName === 'string' || hello.msg === 'isdbgrid');
    support.set(client, known);
  }
  return known;
}

/** Whether the current call already runs inside inTransaction() (and so joins it). */
export function inTransactionNow(): boolean {
  return commitQueue.getStore() !== undefined;
}

/**
 * Runs fn in a transaction (or joins the one already running). The driver retries fn on
 * transient errors such as a write conflict with a concurrent transaction, so fn must only
 * write through Mongoose and leave other side effects to afterCommit().
 */
export async function inTransaction<T>(fn: () => Promise<T>): Promise<T> {
  if (inTransactionNow()) return fn();
  const queue: Callback[] = [];
  let result: T;
  if (await supportsTransactions()) {
    result = await mongoose.connection.transaction(() => {
      queue.length = 0; // a retried attempt starts over
      return commitQueue.run(queue, fn);
    });
  } else {
    if (!warned) {
      warned = true;
      logger.warn('MongoDB is not a replica set: multi-document writes run without transactions');
    }
    result = await commitQueue.run(queue, fn);
  }
  for (const callback of queue) {
    try {
      await callback();
    } catch (error) {
      logger.error('After-commit step failed', {
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
    }
  }
  return result;
}

/** Runs callback after the current transaction commits, or now when there is none. */
export async function afterCommit(callback: Callback): Promise<void> {
  const queue = commitQueue.getStore();
  if (queue) queue.push(callback);
  else await callback();
}

/** Startup check: production needs transactions; elsewhere a standalone mongod only warns. */
export async function assertTransactionSupport(nodeEnv: string): Promise<void> {
  if (await supportsTransactions()) return;
  if (nodeEnv === 'production') {
    throw new Error(
      'MongoDB must be a replica set or sharded cluster (Atlas is): Scoop needs transactions',
    );
  }
  logger.warn('MongoDB is a standalone server: transactions are off (development only)');
  warned = true;
}

/** True for a unique-index violation (E11000), from the driver or Mongoose. */
export function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

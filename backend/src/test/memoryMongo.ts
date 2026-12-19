// Test helper: an in-memory MongoDB per test file. Tests never touch Atlas.
// A one-node replica set, like Atlas, so transactions (db/transaction.ts) really run.
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';

let server: MongoMemoryReplSet | undefined;

/** Starts mongod and connects mongoose. First run downloads the mongod binary (cached after). */
export async function startMemoryMongo(): Promise<void> {
  server = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  await mongoose.connect(server.getUri(), { dbName: 'scoop_test' });
  // Build indexes (e.g. unique email) before tests rely on them.
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
}

export async function stopMemoryMongo(): Promise<void> {
  await mongoose.disconnect();
  await server?.stop();
  server = undefined;
}

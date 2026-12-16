// Test helper: an in-memory MongoDB per test file. Tests never touch Atlas.
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

let server: MongoMemoryServer | undefined;

/** Starts mongod and connects mongoose. First run downloads the mongod binary (cached after). */
export async function startMemoryMongo(): Promise<void> {
  server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri(), { dbName: 'scoop_test' });
  // Build indexes (e.g. unique email) before tests rely on them.
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
}

export async function stopMemoryMongo(): Promise<void> {
  await mongoose.disconnect();
  await server?.stop();
  server = undefined;
}

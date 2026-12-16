// Connectivity check: `npm run db:ping`.
// Prints ONLY "DB OK: <database name>" or "DB FAILED: <error type/code>".
// Never prints the connection string or error.message (driver messages can contain hostnames).
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { applyDnsServers, dnsServersSchema } from '../src/config/dns.js';

const envPath = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envPath)) process.loadEnvFile(envPath);

// Must run before mongoose.connect so the SRV lookup uses these servers.
const dnsServers = dnsServersSchema.safeParse(process.env.DNS_SERVERS);
if (!dnsServers.success) {
  console.log('DB FAILED: DNS_SERVERS is invalid (each entry must be an IPv4 or IPv6 address)');
  process.exit(1);
}
applyDnsServers(dnsServers.data, (message) => {
  console.log(message);
});

function describeError(err: unknown): string {
  if (!(err instanceof Error)) return 'UnknownError';
  const parts = [err.name];
  const { code, codeName, syscall } = err as {
    code?: unknown;
    codeName?: unknown;
    syscall?: unknown;
  };
  if (typeof codeName === 'string') parts.push(codeName);
  if (typeof code === 'number' || typeof code === 'string') parts.push(`code ${String(code)}`);
  // syscall names the failing operation (e.g. querySrv = DNS lookup, connect = TCP); it holds no hostname.
  if (typeof syscall === 'string') parts.push(`syscall ${syscall}`);
  return parts.join(' / ');
}

const uri = process.env.MONGODB_URI;

if (!uri) {
  console.log('DB FAILED: MONGODB_URI is not set');
  process.exitCode = 1;
} else {
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 });
    const db = mongoose.connection.db;
    if (!db) throw new Error('No database handle after connect');
    await db.command({ ping: 1 });
    const note =
      db.databaseName === 'test' ? ' (no database name in the URI, so the driver used "test")' : '';
    console.log(`DB OK: ${db.databaseName}${note}`);
  } catch (err) {
    console.log(`DB FAILED: ${describeError(err)}`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

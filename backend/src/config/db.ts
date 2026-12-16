// MongoDB connection. Logs connection events by name only: never the URI or host.
import mongoose from 'mongoose';
import { logger } from '../utils/logger.js';
import { applyDnsServers, type DnsServers } from './dns.js';

let listenersAttached = false;
let closingDeliberately = false;
let everConnected = false;

function attachConnectionListeners(): void {
  if (listenersAttached) return;
  listenersAttached = true;
  const conn = mongoose.connection;
  conn.on('connected', () => {
    everConnected = true;
    logger.info('MongoDB connected', { dbName: conn.name });
  });
  conn.on('disconnected', () => {
    if (!everConnected) return; // Initial connect failure: connectDatabase() rejects instead.
    if (closingDeliberately) logger.info('MongoDB disconnected');
    else logger.warn('MongoDB disconnected unexpectedly; the driver will keep retrying');
  });
  conn.on('reconnected', () => {
    logger.info('MongoDB reconnected');
  });
  conn.on('error', (error: Error) => {
    logger.error('MongoDB connection error', { errorName: error.name });
  });
}

export async function connectDatabase(options: {
  uri: string;
  dnsServers: DnsServers;
}): Promise<void> {
  // Must run before connect so mongodb+srv:// SRV lookups use these servers.
  applyDnsServers(options.dnsServers, (message) => {
    logger.info(message);
  });
  attachConnectionListeners();
  await mongoose.connect(options.uri, { serverSelectionTimeoutMS: 10_000 });
}

export function isDatabaseReady(): boolean {
  return mongoose.connection.readyState === mongoose.ConnectionStates.connected;
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== mongoose.ConnectionStates.disconnected) {
    closingDeliberately = true;
    await mongoose.disconnect();
  }
}

/** Error description that is safe to log: name and code only (messages can contain hosts). */
export function describeDbError(error: unknown): Record<string, string> {
  if (!(error instanceof Error)) return { errorName: 'UnknownError' };
  const { code, codeName, syscall } = error as {
    code?: unknown;
    codeName?: unknown;
    syscall?: unknown;
  };
  return {
    errorName: error.name,
    ...(typeof codeName === 'string' ? { codeName } : {}),
    ...(typeof code === 'string' || typeof code === 'number' ? { code: String(code) } : {}),
    ...(typeof syscall === 'string' ? { syscall } : {}),
  };
}

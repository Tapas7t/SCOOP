// Entry point: validate env → configure logging → connect MongoDB → start HTTP → shut down gracefully.
import { sentryEnabled } from './instrument.js'; // First: initialises Sentry before express loads.
import * as Sentry from '@sentry/node';
import { createApp, effectiveTrustProxyHops } from './app.js';
import {
  connectDatabase,
  describeDbError,
  disconnectDatabase,
  isDatabaseReady,
} from './config/db.js';
import { env } from './config/env.js';
import { assertTransactionSupport } from './db/transaction.js';
import { withoutTenantScope } from './db/tenantContext.js';
import { tmpdir } from 'node:os';
import { startJobs } from './jobs/scheduler.js';
import { logDemoResetOutcomes, resetDemoTenants } from './modules/demo/demoReset.js';
import { ensureDuplicateGuard } from './modules/leads/leadIndexes.js';
import { migrateRuleSettings } from './modules/settings/rules.js';
import { attachRealtime } from './realtime/socketServer.js';
import { defaultUploadDir } from './modules/imports/imports.routes.js';
import { cleanUpImports } from './modules/imports/imports.service.js';
import { importWorker } from './modules/imports/importWorker.js';
import { createMailer } from './services/mailer.js';
import { durationToMs } from './utils/duration.js';
import { configureLogger, logger } from './utils/logger.js';

configureLogger({ nodeEnv: env.NODE_ENV, level: env.LOG_LEVEL });

// Connect before listening; without a database the API is useless, so exit and let the host restart us.
try {
  await connectDatabase({ uri: env.MONGODB_URI, dnsServers: env.DNS_SERVERS });
} catch (error) {
  logger.error('Could not connect to MongoDB; exiting', describeDbError(error));
  process.exit(1);
}
try {
  // Lead writes and their history commit together; production refuses to run without that.
  await assertTransactionSupport(env.NODE_ENV);
} catch (error) {
  logger.error('MongoDB cannot run transactions; exiting', describeDbError(error));
  process.exit(1);
}

// The database's duplicate-lead guard. MongoDB refuses to build it while duplicates exist;
// that must never go unnoticed, so production stops here instead of running without it.
const missingGuard = await withoutTenantScope('startup: lead duplicate indexes', () =>
  ensureDuplicateGuard(),
);
if (missingGuard.length > 0) {
  logger.error(
    'Duplicate-lead protection is missing: run `npm run db:migrate-lead-indexes` for details',
    { missingIndexes: missingGuard.join(',') },
  );
  if (env.NODE_ENV === 'production') process.exit(1);
}

// Older businesses stored autoReassign as a boolean (Phase 1); safe to repeat.
const migrated = await withoutTenantScope('rules settings migration', () => migrateRuleSettings());
if (migrated > 0) logger.info('Upgraded rule settings', { count: migrated });

// Public demo (C8): reset the demo businesses before taking requests, when due (at most once
// in 20 hours; checks in modules/demo/demoReset.ts). A free host wakes from sleep through here,
// so visitors meet fresh demo data instead of losing their session to a reset mid-visit.
const demoTenantIds = env.DEMO_TENANT_IDS ?? [];
async function resetDemo(): Promise<number> {
  const outcomes = await resetDemoTenants({ tenantIds: demoTenantIds });
  logDemoResetOutcomes(outcomes);
  return outcomes.filter((o) => o.result === 'reset').length;
}
if (demoTenantIds.length > 0) {
  try {
    await resetDemo();
  } catch (error) {
    logger.error('Demo reset at start-up failed', {
      errorName: error instanceof Error ? error.name : typeof error,
    });
  }
}

const mailer = createMailer({
  nodeEnv: env.NODE_ENV,
  from: env.EMAIL_FROM,
  smtp:
    env.SMTP_HOST === undefined
      ? undefined
      : { host: env.SMTP_HOST, port: env.SMTP_PORT, user: env.SMTP_USER, pass: env.SMTP_PASS },
  brevo: env.BREVO_API_KEY === undefined ? undefined : { apiKey: env.BREVO_API_KEY },
});
logger.info('Email transport', {
  transport:
    env.BREVO_API_KEY !== undefined ? 'brevo-api' : env.SMTP_HOST !== undefined ? 'smtp' : 'log',
});

const originLockSecrets = [env.ORIGIN_LOCK_SECRET, env.ORIGIN_LOCK_SECRET_PREVIOUS].filter(
  (s): s is string => s !== undefined,
);
const hopDiagnostic = env.ORIGIN_LOCK_HOP_DIAGNOSTIC === 'true';
logger.info('Origin lock', {
  enabled: env.ORIGIN_LOCK === 'on' && originLockSecrets.length > 0,
  secrets: originLockSecrets.length,
  hopDiagnostic,
});
if (hopDiagnostic) {
  logger.warn('Proxy hop diagnostic is on: staging only, turn it off after measuring');
}

const trustProxyHops = effectiveTrustProxyHops({
  nodeEnv: env.NODE_ENV,
  trustProxyHops: env.TRUST_PROXY,
});
// Names and numbers only. Verify on the host that req.ip shows real client addresses.
logger.info('Reverse proxy trust', {
  trustProxyHops,
  source: env.TRUST_PROXY === undefined ? 'default' : 'TRUST_PROXY',
});

const uploadDir = env.IMPORT_UPLOAD_DIR ?? defaultUploadDir(tmpdir());
const app = createApp({
  nodeEnv: env.NODE_ENV,
  corsOrigins: env.CORS_ORIGINS,
  trustProxyHops,
  ...(env.ORIGIN_LOCK === 'on' && originLockSecrets.length > 0
    ? {
        originLock: {
          secrets: originLockSecrets,
          ...(hopDiagnostic
            ? { hopDiagnostic: { expectedIpSha256: env.ORIGIN_LOCK_TESTER_IP_SHA256 } }
            : {}),
        },
      }
    : {}),
  isDatabaseReady,
  auth: {
    accessTokenSecret: env.JWT_ACCESS_SECRET,
    platformTokenSecret: env.PLATFORM_JWT_SECRET,
    accessTokenTtl: env.JWT_ACCESS_EXPIRES_IN,
    refreshTokenTtlMs: durationToMs(env.JWT_REFRESH_EXPIRES_IN),
    clientUrl: env.CLIENT_URL,
    secureCookies: env.NODE_ENV === 'production',
    encryptionKey: env.ENCRYPTION_KEY,
  },
  imports: {
    maxBytes: Math.round(env.IMPORT_MAX_MB * 1024 * 1024),
    maxRows: env.IMPORT_MAX_ROWS,
    uploadDir,
  },
  mailer,
});
if (env.SMTP_HOST === undefined && env.BREVO_API_KEY === undefined) {
  logger.warn('Email not configured: emails (invites, resets, reminders, digests) will be logged');
}

const server = app.listen(env.PORT, (error?: Error) => {
  if (error) {
    logger.error('Failed to start HTTP server', { errorName: error.name });
    process.exit(1);
  }
  logger.info('Scoop API listening', { port: env.PORT, nodeEnv: env.NODE_ENV });
});

// Live updates share the HTTP server (same origin rules as the API).
const io = attachRealtime(server, {
  corsOrigins: env.CORS_ORIGINS,
  accessTokenSecret: env.JWT_ACCESS_SECRET,
});

const stopJobs = startJobs({
  // Includes imports that were cut off by the last shutdown: they continue where they stopped.
  processImports: () => importWorker.drain(),
  cleanupImports: () => cleanUpImports(uploadDir),
  ...(demoTenantIds.length > 0 ? { resetDemo } : {}),
  mailer,
  clientUrl: env.CLIENT_URL,
});

const SHUTDOWN_TIMEOUT_MS = 10_000;
let shuttingDown = false;

async function closeResources(): Promise<void> {
  await stopJobs();
  await importWorker.stop();
  try {
    await disconnectDatabase();
    logger.info('MongoDB connection closed');
  } catch (error) {
    logger.error('Error while closing MongoDB connection', describeDbError(error));
  }
  if (sentryEnabled) await Sentry.close(2_000);
}

function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('Shutting down', { signal });
  // An import in progress stops after its current batch and goes back to the queue, so the next
  // instance continues it at once (closeResources waits for that).
  void importWorker.stop();

  const forceExit = setTimeout(() => {
    logger.error('Graceful shutdown timed out; forcing exit');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();

  // Stop accepting connections, let in-flight requests finish, drop idle keep-alive sockets,
  // then close MongoDB.
  // Live connections would hold the HTTP server open: end them first (clients reconnect elsewhere).
  io.disconnectSockets(true);
  io.engine.close();
  server.close((closeError) => {
    void closeResources().finally(() => {
      if (closeError) {
        logger.error('Error while closing HTTP server', { errorName: closeError.name });
        process.exit(1);
      }
      logger.info('HTTP server closed');
      process.exit(0);
    });
  });
  server.closeIdleConnections();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection', {
    errorName: reason instanceof Error ? reason.name : typeof reason,
  });
});

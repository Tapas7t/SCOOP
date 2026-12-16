// Entry point: validate env → configure logging → connect MongoDB → start HTTP → shut down gracefully.
import { sentryEnabled } from './instrument.js'; // First: initialises Sentry before express loads.
import * as Sentry from '@sentry/node';
import { createApp } from './app.js';
import {
  connectDatabase,
  describeDbError,
  disconnectDatabase,
  isDatabaseReady,
} from './config/db.js';
import { env } from './config/env.js';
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

const app = createApp({
  nodeEnv: env.NODE_ENV,
  corsOrigins: env.CORS_ORIGINS,
  isDatabaseReady,
  auth: {
    accessTokenSecret: env.JWT_ACCESS_SECRET,
    platformTokenSecret: env.PLATFORM_JWT_SECRET,
    accessTokenTtl: env.JWT_ACCESS_EXPIRES_IN,
    refreshTokenTtlMs: durationToMs(env.JWT_REFRESH_EXPIRES_IN),
    clientUrl: env.CLIENT_URL,
    secureCookies: env.NODE_ENV === 'production',
  },
  mailer: createMailer({
    nodeEnv: env.NODE_ENV,
    from: env.EMAIL_FROM,
    smtp:
      env.SMTP_HOST === undefined
        ? undefined
        : { host: env.SMTP_HOST, port: env.SMTP_PORT, user: env.SMTP_USER, pass: env.SMTP_PASS },
  }),
});
if (env.SMTP_HOST === undefined) {
  logger.warn('SMTP not configured: invite and password-reset links will be logged, not emailed');
}

const server = app.listen(env.PORT, (error?: Error) => {
  if (error) {
    logger.error('Failed to start HTTP server', { errorName: error.name });
    process.exit(1);
  }
  logger.info('Scoop API listening', { port: env.PORT, nodeEnv: env.NODE_ENV });
});

const SHUTDOWN_TIMEOUT_MS = 10_000;
let shuttingDown = false;

async function closeResources(): Promise<void> {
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

  const forceExit = setTimeout(() => {
    logger.error('Graceful shutdown timed out; forcing exit');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();

  // Stop accepting connections, let in-flight requests finish, drop idle keep-alive sockets,
  // then close MongoDB.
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

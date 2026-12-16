// Entry point: validate env → configure logging → start HTTP → shut down gracefully.
import { sentryEnabled } from './instrument.js'; // First: initialises Sentry before express loads.
import * as Sentry from '@sentry/node';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { configureLogger, logger } from './utils/logger.js';

configureLogger({ nodeEnv: env.NODE_ENV, level: env.LOG_LEVEL });

// TODO(db step): src/config/db.ts applies DNS_SERVERS and connects to MongoDB here, before listen.

const app = createApp({
  nodeEnv: env.NODE_ENV,
  corsOrigins: env.CORS_ORIGINS,
});

const server = app.listen(env.PORT, (error?: Error) => {
  if (error) {
    logger.error('Failed to start HTTP server', { errorName: error.name });
    process.exit(1);
  }
  logger.info('Scoop API listening', { port: env.PORT, nodeEnv: env.NODE_ENV });
});

const SHUTDOWN_TIMEOUT_MS = 10_000;
let shuttingDown = false;

function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('Shutting down', { signal });

  const forceExit = setTimeout(() => {
    logger.error('Graceful shutdown timed out; forcing exit');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();

  // Stop accepting connections, let in-flight requests finish, drop idle keep-alive sockets.
  server.close((closeError) => {
    // TODO(db step): await mongoose.disconnect() here.
    void (sentryEnabled ? Sentry.close(2_000) : Promise.resolve(true)).finally(() => {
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

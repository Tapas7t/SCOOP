// Express app factory: middleware stack in blueprint order (Section 4 / PRD §6).
// No listen() here, so tests can drive the app with supertest.
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestId, requestLogger } from './middleware/requestContext.js';
import { mongoSanitize } from './middleware/sanitize.js';
import { apiRateLimiter, corsOptions } from './middleware/security.js';
import { createHealthRouter } from './routes/health.js';
import { v1Router } from './routes/v1.js';

export interface AppConfig {
  nodeEnv: 'development' | 'production' | 'test';
  corsOrigins: readonly string[];
  /** Readiness probe for GET /ready (db.ts in production, a stub in tests). */
  isDatabaseReady: () => boolean;
}

export function createApp(config: AppConfig): Express {
  const app = express();
  app.disable('x-powered-by');
  // Render / Railway put one proxy hop in front of the API: trust it so rate limits see client IPs.
  if (config.nodeEnv === 'production') app.set('trust proxy', 1);

  // 1. Sentry: initialised in instrument.ts (loaded before express); v11's expressIntegration
  //    captures 5xx errors itself, so no Sentry middleware is mounted here.
  // Request id + access log first, so every response (including CORS / 413 errors) carries an id.
  app.use(requestId());
  app.use(requestLogger());

  // 2. Security headers
  app.use(helmet());
  // 3. CORS: explicit origins, credentials for the refresh cookie
  app.use(cors(corsOptions(config.corsOrigins)));
  // 4. Body parsing with size limits
  app.use(express.json({ limit: '10kb' }));
  app.use(express.urlencoded({ extended: false, limit: '10kb' }));
  // 5. NoSQL injection prevention
  app.use(mongoSanitize());

  // Health routes: outside /api, so outside every rate limit
  app.use(createHealthRouter({ isDatabaseReady: config.isDatabaseReady }));

  // 6. Global /api rate limit (auth-specific limits arrive with the auth routes)
  app.use('/api', apiRateLimiter());
  // 7. Versioned API
  app.use('/api/v1', v1Router);

  // 8. 404 → central error handler (always last)
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

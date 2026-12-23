// Express app factory: middleware stack in blueprint order (Section 4 / PRD §6).
// No listen() here, so tests can drive the app with supertest.
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestId, requestLogger } from './middleware/requestContext.js';
import { noStore, originLock, type OriginLockConfig } from './middleware/originLock.js';
import { mongoSanitize } from './middleware/sanitize.js';
import { apiRateLimiter, authRateLimiter, corsOptions } from './middleware/security.js';
import type { AuthConfig } from './modules/auth/auth.config.js';
import { createAuthService } from './modules/auth/auth.service.js';
import { createSignupService } from './modules/auth/signup.service.js';
import { createFollowUpsService } from './modules/followUps/followUps.service.js';
import { createImportsService, type ImportsConfig } from './modules/imports/imports.service.js';
import { createLeadsService } from './modules/leads/leads.service.js';
import { createNotificationsService } from './modules/notifications/notifications.service.js';
import { createReportsService } from './modules/reports/reports.service.js';
import { createPlatformService } from './modules/platform/platform.service.js';
import { createTeamService } from './modules/team/team.service.js';
import { createHealthRouter } from './routes/health.js';
import { createV1Router } from './routes/v1.js';
import type { Mailer } from './services/mailer.js';

export interface AppConfig {
  nodeEnv: 'development' | 'production' | 'test';
  corsOrigins: readonly string[];
  /**
   * Reverse proxies in front of Node (Express `trust proxy` hop count, from TRUST_PROXY).
   * Default: 1 in production, 0 elsewhere. Never `true`: that would trust every forwarded hop.
   */
  trustProxyHops?: number;
  /**
   * Origin lock (zero-cost deployment, C2): when set, every request except GET/HEAD /health and
   * /ready must carry one of these secrets in X-Origin-Lock (added by the web app's proxy).
   * Unset: no lock (development, tests, and deployments where the API has its own domain).
   */
  originLock?: OriginLockConfig;
  /** Readiness probe for GET /ready (db.ts in production, a stub in tests). */
  isDatabaseReady: () => boolean;
  auth: AuthConfig;
  mailer: Mailer;
  /** Upload size / row caps and where uploads wait until processed (PRD IMP-1, IMP-9). */
  imports: ImportsConfig;
  /**
   * PRD §8 limits: api 100/min (per signed-in user, else per IP), credential checks 10/min per
   * IP, imports 10/h per business. The rest keep office networks (many people, one IP) from
   * sharing one budget: see middleware/security.ts. Tests raise them.
   */
  rateLimits?: {
    apiPerMinute?: number;
    /** Ceiling on all /api traffic from one IP (default 1,000/min). */
    apiPerIpPerMinute?: number;
    authPerMinute?: number;
    /** Refreshes per minute for one live session (default 20). */
    refreshPerSessionPerMinute?: number;
    /** Refreshes per minute per IP whose cookie matches no live session (default 10). */
    unknownRefreshPerMinute?: number;
    /** Ceiling on refresh + logout from one IP (default 300/min). */
    sessionTrafficPerIpPerMinute?: number;
    importsPerHour?: number;
    exportsPerHour?: number;
    signupsPerHour?: number;
    /** Invite resends per platform owner (default 20). */
    inviteResendsPerHour?: number;
  };
}

/** The hop count createApp trusts (also logged at startup). */
export function effectiveTrustProxyHops(config: Pick<AppConfig, 'nodeEnv' | 'trustProxyHops'>) {
  const hops = config.trustProxyHops ?? (config.nodeEnv === 'production' ? 1 : 0);
  if (!Number.isInteger(hops) || hops < 0 || hops > 5) {
    throw new Error('trustProxyHops must be a whole number from 0 to 5');
  }
  return hops;
}

export function createApp(config: AppConfig): Express {
  const app = express();
  app.disable('x-powered-by');
  // Trust exactly the configured number of proxy hops, so req.ip (rate limits, sessions, audit)
  // is the client's address and a client can't choose its own by sending X-Forwarded-For.
  app.set('trust proxy', effectiveTrustProxyHops(config));

  // 1. Sentry: initialised in instrument.ts (loaded before express); v11's expressIntegration
  //    captures 5xx errors itself, so no Sentry middleware is mounted here.
  // Request id + access log first, so every response (including CORS / 413 errors) carries an id.
  app.use(requestId());
  app.use(requestLogger());

  // 2. Security headers
  app.use(helmet());
  // Origin lock before anything else reads the request: a request that didn't come through the
  // web app's proxy gets no CORS answer, no parsing, no rate-limit bucket and no route.
  if (config.originLock) app.use(originLock(config.originLock));
  // API answers are per user and per moment: never cached by a browser, proxy or CDN (C6).
  app.use('/api', noStore());
  // 3. CORS: explicit origins, credentials for the refresh cookie
  app.use(cors(corsOptions(config.corsOrigins)));
  // 4. Body parsing with size limits
  app.use(express.json({ limit: '10kb' }));
  app.use(express.urlencoded({ extended: false, limit: '10kb' }));
  // Refresh-token cookie (unsigned: the token itself is 32 random bytes, stored hashed).
  app.use(cookieParser());
  // 5. NoSQL injection prevention
  app.use(mongoSanitize());

  // Health routes: outside /api, so outside every rate limit
  app.use(createHealthRouter({ isDatabaseReady: config.isDatabaseReady }));

  // 6. Rate limits: global /api (per signed-in user, else per IP, under a per-IP ceiling);
  //    strict per-IP limit on credential checks (tenant auth, platform login). Session upkeep
  //    under /auth (refresh, logout, signed-in routes) has its own limits in auth.routes.ts.
  const limits = config.rateLimits ?? {};
  app.use(
    '/api',
    apiRateLimiter(config.auth.accessTokenSecret, {
      perMinute: limits.apiPerMinute,
      perIpPerMinute: limits.apiPerIpPerMinute,
    }),
  );
  app.use('/api/v1/auth', authRateLimiter(limits.authPerMinute, { exemptSessionTraffic: true }));
  // Exempt here means logout and session restore: failed sign-ins from the same address must not
  // stop an owner from signing out, and reloading a page must not use up sign-in attempts.
  app.use(
    '/api/v1/platform/auth',
    authRateLimiter(limits.authPerMinute, { exemptSessionTraffic: true }),
  );

  // 7. Versioned API. Per route: requireAuth → tenantContext → roleGuard → validate → controller
  const auth = createAuthService({ config: config.auth, mailer: config.mailer });
  const signup = createSignupService({ config: config.auth, mailer: config.mailer });
  const platform = createPlatformService({ config: config.auth, mailer: config.mailer, auth });
  const team = createTeamService({ auth });
  const leads = createLeadsService();
  const followUps = createFollowUpsService();
  const notifications = createNotificationsService();
  const reports = createReportsService();
  const imports = createImportsService(config.imports);
  app.use(
    '/api/v1',
    createV1Router({
      config: config.auth,
      corsOrigins: config.corsOrigins,
      auth,
      signup,
      signupsPerHour: config.rateLimits?.signupsPerHour,
      sessionLimits: {
        refreshPerSessionPerMinute: limits.refreshPerSessionPerMinute,
        unknownRefreshPerMinute: limits.unknownRefreshPerMinute,
        perIpPerMinute: limits.sessionTrafficPerIpPerMinute,
      },
      passwordChecksPerMinute: limits.authPerMinute,
      platform,
      inviteResendsPerHour: limits.inviteResendsPerHour,
      team,
      leads,
      followUps,
      notifications,
      reports,
      imports,
      importsConfig: config.imports,
      ...(config.rateLimits?.importsPerHour === undefined
        ? {}
        : { importsPerHour: config.rateLimits.importsPerHour }),
      ...(config.rateLimits?.exportsPerHour === undefined
        ? {}
        : { exportsPerHour: config.rateLimits.exportsPerHour }),
    }),
  );

  // 8. 404 → central error handler (always last)
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

// /api/v1 router: mounts the feature modules.
import { Router } from 'express';
import type { SessionLimits } from '../middleware/security.js';
import type { AuthConfig } from '../modules/auth/auth.config.js';
import { createAuthRouter } from '../modules/auth/auth.routes.js';
import type { AuthService } from '../modules/auth/auth.service.js';
import type { SignupService } from '../modules/auth/signup.service.js';
import { createPlatformRouter } from '../modules/platform/platform.routes.js';
import type { PlatformService } from '../modules/platform/platform.service.js';
import { createLeadsRouter } from '../modules/leads/leads.routes.js';
import type { LeadsService } from '../modules/leads/leads.service.js';
import { createTeamRouter } from '../modules/team/team.routes.js';
import type { TeamService } from '../modules/team/team.service.js';
import { createUsersRouter } from '../modules/users/users.routes.js';
import { createFollowUpsRouter } from '../modules/followUps/followUps.routes.js';
import type { FollowUpsService } from '../modules/followUps/followUps.service.js';
import { createImportsRouter } from '../modules/imports/imports.routes.js';
import type { ImportsConfig, ImportsService } from '../modules/imports/imports.service.js';
import { createNotificationsRouter } from '../modules/notifications/notifications.routes.js';
import type { NotificationsService } from '../modules/notifications/notifications.service.js';
import { createSettingsRouter } from '../modules/settings/settings.routes.js';
import { createReportsRouter } from '../modules/reports/reports.routes.js';
import type { ReportsService } from '../modules/reports/reports.service.js';

export interface V1Deps {
  config: AuthConfig;
  /** The SPA origins (CORS_ORIGINS): the only origins the refresh cookie routes accept. */
  corsOrigins: readonly string[];
  auth: AuthService;
  signup: SignupService;
  signupsPerHour?: number | undefined;
  sessionLimits?: SessionLimits;
  passwordChecksPerMinute?: number | undefined;
  platform: PlatformService;
  inviteResendsPerHour?: number | undefined;
  team: TeamService;
  leads: LeadsService;
  followUps: FollowUpsService;
  notifications: NotificationsService;
  reports: ReportsService;
  imports: ImportsService;
  importsConfig: ImportsConfig;
  importsPerHour?: number;
  exportsPerHour?: number;
}

export function createV1Router(deps: V1Deps): Router {
  const router = Router();
  router.use(
    '/auth',
    createAuthRouter({
      auth: deps.auth,
      signup: deps.signup,
      config: deps.config,
      corsOrigins: deps.corsOrigins,
      signupsPerHour: deps.signupsPerHour,
      sessionLimits: deps.sessionLimits,
      passwordChecksPerMinute: deps.passwordChecksPerMinute,
    }),
  );
  const accessTokenSecret = deps.config.accessTokenSecret;
  router.use('/users', createUsersRouter({ accessTokenSecret, team: deps.team }));
  router.use('/team', createTeamRouter({ team: deps.team, accessTokenSecret }));
  router.use(
    '/leads',
    createLeadsRouter({
      leads: deps.leads,
      followUps: deps.followUps,
      accessTokenSecret,
      ...(deps.exportsPerHour === undefined ? {} : { exportsPerHour: deps.exportsPerHour }),
    }),
  );
  router.use(
    '/follow-ups',
    createFollowUpsRouter({ followUps: deps.followUps, accessTokenSecret }),
  );
  router.use(
    '/notifications',
    createNotificationsRouter({ notifications: deps.notifications, accessTokenSecret }),
  );
  router.use(
    '/imports',
    createImportsRouter({
      imports: deps.imports,
      config: deps.importsConfig,
      accessTokenSecret,
      ...(deps.importsPerHour === undefined ? {} : { importsPerHour: deps.importsPerHour }),
    }),
  );
  router.use('/settings', createSettingsRouter({ accessTokenSecret }));
  router.use(
    '/reports',
    createReportsRouter({
      reports: deps.reports,
      accessTokenSecret,
      ...(deps.exportsPerHour === undefined ? {} : { exportsPerHour: deps.exportsPerHour }),
    }),
  );
  router.use(
    '/platform',
    createPlatformRouter({
      platform: deps.platform,
      config: deps.config,
      corsOrigins: deps.corsOrigins,
      sessionLimits: deps.sessionLimits,
      inviteResendsPerHour: deps.inviteResendsPerHour,
    }),
  );
  return router;
}

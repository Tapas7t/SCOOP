// /api/v1 router: mounts the feature modules.
import { Router } from 'express';
import type { AuthConfig } from '../modules/auth/auth.config.js';
import { createAuthRouter } from '../modules/auth/auth.routes.js';
import type { AuthService } from '../modules/auth/auth.service.js';
import { createPlatformRouter } from '../modules/platform/platform.routes.js';
import type { PlatformService } from '../modules/platform/platform.service.js';
import { createLeadsRouter } from '../modules/leads/leads.routes.js';
import type { LeadsService } from '../modules/leads/leads.service.js';
import { createTeamRouter } from '../modules/team/team.routes.js';
import type { TeamService } from '../modules/team/team.service.js';
import { createUsersRouter } from '../modules/users/users.routes.js';

export interface V1Deps {
  config: AuthConfig;
  auth: AuthService;
  platform: PlatformService;
  team: TeamService;
  leads: LeadsService;
}

export function createV1Router(deps: V1Deps): Router {
  const router = Router();
  router.use('/auth', createAuthRouter({ auth: deps.auth, config: deps.config }));
  const accessTokenSecret = deps.config.accessTokenSecret;
  router.use('/users', createUsersRouter({ accessTokenSecret, team: deps.team }));
  router.use('/team', createTeamRouter({ team: deps.team, accessTokenSecret }));
  router.use('/leads', createLeadsRouter({ leads: deps.leads, accessTokenSecret }));
  router.use(
    '/platform',
    createPlatformRouter({
      platform: deps.platform,
      platformTokenSecret: deps.config.platformTokenSecret,
    }),
  );
  return router;
}

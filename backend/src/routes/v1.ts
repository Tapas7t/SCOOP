// /api/v1 router: mounts the feature modules.
import { Router } from 'express';
import type { AuthConfig } from '../modules/auth/auth.config.js';
import { createAuthRouter } from '../modules/auth/auth.routes.js';
import type { AuthService } from '../modules/auth/auth.service.js';
import { createPlatformRouter } from '../modules/platform/platform.routes.js';
import type { PlatformService } from '../modules/platform/platform.service.js';
import { createUsersRouter } from '../modules/users/users.routes.js';

export interface V1Deps {
  config: AuthConfig;
  auth: AuthService;
  platform: PlatformService;
}

export function createV1Router(deps: V1Deps): Router {
  const router = Router();
  router.use('/auth', createAuthRouter({ auth: deps.auth, config: deps.config }));
  router.use('/users', createUsersRouter({ accessTokenSecret: deps.config.accessTokenSecret }));
  router.use(
    '/platform',
    createPlatformRouter({
      platform: deps.platform,
      platformTokenSecret: deps.config.platformTokenSecret,
    }),
  );
  return router;
}

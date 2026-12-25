// /api/v1/platform: platform owner only. Separate login, secret and guard from tenant users;
// tenant access tokens are rejected here (and platform tokens on tenant routes).
import { type CookieOptions, type Response, Router } from 'express';
import {
  checkPlatformToken,
  getPlatformAdmin,
  getPlatformAdminId,
  requestMeta,
  requirePlatformAuth,
} from '../../middleware/auth.js';
import {
  allowedOriginOnly,
  platformInviteLimiter,
  type SessionLimits,
  sessionTrafficIpLimiter,
} from '../../middleware/security.js';
import { validate } from '../../middleware/validate.js';
import { AppError } from '../../utils/AppError.js';
import {
  type AuthConfig,
  PLATFORM_COOKIE_NAME,
  PLATFORM_COOKIE_PATH,
} from '../auth/auth.config.js';
import {
  type ApproveTenantBody,
  approveTenantBody,
  type CreateTenantBody,
  createTenantBody,
  type ListTenantsQuery,
  listTenantsQuery,
  type PlatformLoginBody,
  platformLoginBody,
  type RejectTenantBody,
  rejectTenantBody,
  type UpdatePlatformSettingsBody,
  updatePlatformSettingsBody,
  type TenantAdminParams,
  tenantAdminParams,
  type TenantIdParams,
  tenantIdParams,
  type UpdateTenantBody,
  updateTenantBody,
} from './platform.schemas.js';
import type { PlatformService } from './platform.service.js';

export function createPlatformRouter(deps: {
  platform: PlatformService;
  config: Pick<AuthConfig, 'platformTokenSecret' | 'secureCookies'>;
  /** The SPA origins: the only browser origins session restore accepts. */
  corsOrigins: readonly string[];
  sessionLimits?: SessionLimits | undefined;
  /** Invite resends per hour, per platform owner (default 20). */
  inviteResendsPerHour?: number | undefined;
}): Router {
  const { platform, config } = deps;
  const router = Router();

  const cookieOptions: CookieOptions = {
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: 'strict',
    path: PLATFORM_COOKIE_PATH,
  };
  const clearSessionCookie = (res: Response) => {
    res.clearCookie(PLATFORM_COOKIE_NAME, cookieOptions);
  };

  router.post('/auth/login', validate({ body: platformLoginBody }), async (req, res) => {
    const { email, password, code } = req.body as PlatformLoginBody;
    const result = await platform.login(email, password, code, requestMeta(req));
    // The same token, for the same time: a reload finds the session, but it never lasts longer.
    res.cookie(PLATFORM_COOKIE_NAME, result.accessToken, {
      ...cookieOptions,
      maxAge: result.expiresIn * 1000,
    });
    res.status(200).json({
      success: true,
      data: {
        accessToken: result.accessToken,
        tokenType: 'Bearer',
        expiresIn: result.expiresIn,
        admin: result.admin,
      },
    });
  });

  // A page reload: hands the token of the sign-in in this browser back to the page. No new token
  // is made, so the session still ends when it would have, and the owner's record is checked as
  // on every platform request (deactivated, removed or signed out since: refused).
  router.post(
    '/auth/session',
    sessionTrafficIpLimiter(deps.sessionLimits),
    allowedOriginOnly(deps.corsOrigins),
    async (req, res) => {
      const token: unknown = (req.cookies as Record<string, unknown> | undefined)?.[
        PLATFORM_COOKIE_NAME
      ];
      try {
        if (typeof token !== 'string' || token === '') {
          throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
        }
        const session = await checkPlatformToken(token, config.platformTokenSecret, req.id);
        res.status(200).json({
          success: true,
          data: {
            accessToken: token,
            tokenType: 'Bearer',
            expiresIn: Math.max(0, Math.floor((session.expiresAt.getTime() - Date.now()) / 1000)),
            admin: session.admin,
          },
        });
      } catch (error) {
        // Only when the session is really over; after a database problem it can be tried again.
        if (error instanceof AppError && error.statusCode === 401) clearSessionCookie(res);
        throw error;
      }
    },
  );

  router.use(requirePlatformAuth(config.platformTokenSecret));

  router.post('/auth/logout', async (req, res) => {
    const { id, tokenVersion } = getPlatformAdmin(req);
    await platform.logout(id, tokenVersion, requestMeta(req).ip);
    clearSessionCookie(res);
    res.status(200).json({ success: true, data: { loggedOut: true } });
  });

  router.get('/tenants', validate({ query: listTenantsQuery }), async (req, res) => {
    const result = await platform.listTenants(req.query as unknown as ListTenantsQuery);
    res.status(200).json({ success: true, ...result });
  });

  router.post('/tenants', validate({ body: createTenantBody }), async (req, res) => {
    const result = await platform.createTenant(
      req.body as CreateTenantBody,
      getPlatformAdminId(req),
      requestMeta(req).ip,
    );
    res.status(201).json({ success: true, data: result });
  });

  router.get('/tenants/:id', validate({ params: tenantIdParams }), async (req, res) => {
    const { id } = req.params as TenantIdParams;
    res.status(200).json({ success: true, data: await platform.getTenant(id) });
  });

  // A new invite link for a business admin who hasn't joined yet; the earlier link stops working.
  router.post(
    '/tenants/:id/admins/:userId/resend-invite',
    platformInviteLimiter(deps.inviteResendsPerHour),
    validate({ params: tenantAdminParams }),
    async (req, res) => {
      const { id, userId } = req.params as TenantAdminParams;
      const result = await platform.resendAdminInvite(
        id,
        userId,
        getPlatformAdminId(req),
        requestMeta(req).ip,
      );
      res.status(200).json({ success: true, data: result });
    },
  );

  router.patch(
    '/tenants/:id',
    validate({ params: tenantIdParams, body: updateTenantBody }),
    async (req, res) => {
      const { id } = req.params as TenantIdParams;
      const { status } = req.body as UpdateTenantBody;
      const result = await platform.updateTenantStatus(
        id,
        status,
        getPlatformAdminId(req),
        requestMeta(req).ip,
      );
      res.status(200).json({ success: true, data: result });
    },
  );

  // AUTH-10: the approval queue (GET /tenants?status=pending lists it).
  router.post(
    '/tenants/:id/approve',
    validate({ params: tenantIdParams, body: approveTenantBody }),
    async (req, res) => {
      const { id } = req.params as TenantIdParams;
      const { expectedStatus } = req.body as ApproveTenantBody;
      const result = await platform.approveTenant(
        id,
        expectedStatus,
        getPlatformAdminId(req),
        requestMeta(req).ip,
      );
      res.status(200).json({ success: true, data: result });
    },
  );

  router.post(
    '/tenants/:id/reject',
    validate({ params: tenantIdParams, body: rejectTenantBody }),
    async (req, res) => {
      const { id } = req.params as TenantIdParams;
      const { reason } = req.body as RejectTenantBody;
      const result = await platform.rejectTenant(
        id,
        reason,
        getPlatformAdminId(req),
        requestMeta(req).ip,
      );
      res.status(200).json({ success: true, data: result });
    },
  );

  router.get('/settings', async (_req, res) => {
    res.status(200).json({ success: true, data: await platform.getSettings() });
  });

  router.patch('/settings', validate({ body: updatePlatformSettingsBody }), async (req, res) => {
    const { signupMode } = req.body as UpdatePlatformSettingsBody;
    const result = await platform.updateSettings(
      signupMode,
      getPlatformAdminId(req),
      requestMeta(req).ip,
    );
    res.status(200).json({ success: true, data: result });
  });

  return router;
}

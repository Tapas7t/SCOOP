// /api/v1/platform: platform owner only. Separate login, secret and guard from tenant users;
// tenant access tokens are rejected here (and platform tokens on tenant routes).
import { Router } from 'express';
import {
  getPlatformAdmin,
  getPlatformAdminId,
  requestMeta,
  requirePlatformAuth,
} from '../../middleware/auth.js';
import { platformInviteLimiter } from '../../middleware/security.js';
import { validate } from '../../middleware/validate.js';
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
  platformTokenSecret: string;
  /** Invite resends per hour, per platform owner (default 20). */
  inviteResendsPerHour?: number | undefined;
}): Router {
  const { platform } = deps;
  const router = Router();

  router.post('/auth/login', validate({ body: platformLoginBody }), async (req, res) => {
    const { email, password, code } = req.body as PlatformLoginBody;
    const result = await platform.login(email, password, code, requestMeta(req));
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

  router.use(requirePlatformAuth(deps.platformTokenSecret));

  router.post('/auth/logout', async (req, res) => {
    const { id, tokenVersion } = getPlatformAdmin(req);
    await platform.logout(id, tokenVersion, requestMeta(req).ip);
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

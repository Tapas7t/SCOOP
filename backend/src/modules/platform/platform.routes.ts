// /api/v1/platform: platform owner only. Separate login, secret and guard from tenant users;
// tenant access tokens are rejected here (and platform tokens on tenant routes).
import { Router } from 'express';
import { getPlatformAdminId, requestMeta, requirePlatformAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import {
  type CreateTenantBody,
  createTenantBody,
  type ListTenantsQuery,
  listTenantsQuery,
  type PlatformLoginBody,
  platformLoginBody,
  type TenantIdParams,
  tenantIdParams,
  type UpdateTenantBody,
  updateTenantBody,
} from './platform.schemas.js';
import type { PlatformService } from './platform.service.js';

export function createPlatformRouter(deps: {
  platform: PlatformService;
  platformTokenSecret: string;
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

  return router;
}

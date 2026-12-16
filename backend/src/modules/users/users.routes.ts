// /api/v1/users: the signed-in user's own profile.
import { Router } from 'express';
import { getAuth, requireAuth } from '../../middleware/auth.js';
import { tenantContext } from '../../middleware/tenantContext.js';
import { AppError } from '../../utils/AppError.js';
import { Tenant } from '../tenants/tenant.model.js';
import { User } from './user.model.js';

export function createUsersRouter(deps: { accessTokenSecret: string }): Router {
  const router = Router();
  router.use(requireAuth(deps.accessTokenSecret), tenantContext());

  router.get('/me', async (req, res) => {
    const auth = getAuth(req);
    const [user, tenant] = await Promise.all([
      User.findById(auth.userId),
      Tenant.findById(auth.tenantId).select('name slug timezone country currency'),
    ]);
    if (user?.status !== 'active' || !tenant) {
      throw new AppError(404, 'NOT_FOUND', 'Resource not found');
    }
    res.status(200).json({
      success: true,
      data: {
        ...user.toJSON(),
        tenant: {
          id: tenant.id,
          name: tenant.name,
          slug: tenant.slug,
          timezone: tenant.timezone,
          country: tenant.country,
          currency: tenant.currency,
        },
      },
    });
  });

  return router;
}

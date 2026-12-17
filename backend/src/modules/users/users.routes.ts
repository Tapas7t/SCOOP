// /api/v1/users: the signed-in user's own profile.
import { Router } from 'express';
import { getAuth, requireAuth, roleGuard } from '../../middleware/auth.js';
import { tenantContext } from '../../middleware/tenantContext.js';
import { validate } from '../../middleware/validate.js';
import { type AvailabilityBody, availabilityBody } from '../team/team.schemas.js';
import type { TeamService } from '../team/team.service.js';
import { AppError } from '../../utils/AppError.js';
import { Tenant } from '../tenants/tenant.model.js';
import { User } from './user.model.js';

export function createUsersRouter(deps: { accessTokenSecret: string; team: TeamService }): Router {
  const router = Router();
  router.use(requireAuth(deps.accessTokenSecret), tenantContext());

  router.get('/me', async (req, res) => {
    const auth = getAuth(req);
    const [user, tenant] = await Promise.all([
      User.findById(auth.userId),
      Tenant.findById(auth.tenantId).select('name slug timezone country currency settings'),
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
          // Lists the lead screens need (PRD SET-2).
          lostReasons: tenant.settings?.lostReasons ?? [],
          leadSources: tenant.settings?.leadSources ?? [],
        },
      },
    });
  });

  // Available / Away (PRD TEAM-3). Away agents receive no new leads.
  router.patch(
    '/me/availability',
    roleGuard('admin', 'agent'),
    validate({ body: availabilityBody }),
    async (req, res) => {
      const { availability } = req.body as AvailabilityBody;
      const result = await deps.team.setOwnAvailability(getAuth(req), availability);
      res.status(200).json({ success: true, data: result });
    },
  );

  return router;
}

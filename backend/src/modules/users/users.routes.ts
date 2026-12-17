// /api/v1/users: the signed-in user's own profile.
import { Router } from 'express';
import { z } from 'zod';
import { getAuth, requireAuth, roleGuard } from '../../middleware/auth.js';
import { tenantContext } from '../../middleware/tenantContext.js';
import { validate } from '../../middleware/validate.js';
import { type AvailabilityBody, availabilityBody } from '../team/team.schemas.js';
import type { TeamService } from '../team/team.service.js';
import { AppError } from '../../utils/AppError.js';
import { Tenant } from '../tenants/tenant.model.js';
import { User } from './user.model.js';

const emailPrefsBody = z
  .object({ followUpReminders: z.boolean().optional(), dailyDigest: z.boolean().optional() })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { error: 'Nothing to update' });

function emailPrefsOf(user: {
  emailPrefs?: { followUpReminders?: boolean | null; dailyDigest?: boolean | null } | null;
}) {
  return {
    followUpReminders: user.emailPrefs?.followUpReminders ?? true,
    dailyDigest: user.emailPrefs?.dailyDigest ?? true,
  };
}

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
        emailPrefs: emailPrefsOf(user),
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

  // Email preferences (PRD FUP-3, FUP-4): follow-up reminders and the daily digest.
  router.patch(
    '/me/email-prefs',
    roleGuard('admin', 'agent'),
    validate({ body: emailPrefsBody }),
    async (req, res) => {
      const body = req.body as z.output<typeof emailPrefsBody>;
      const set: Record<string, boolean> = {};
      if (body.followUpReminders !== undefined) {
        set['emailPrefs.followUpReminders'] = body.followUpReminders;
      }
      if (body.dailyDigest !== undefined) set['emailPrefs.dailyDigest'] = body.dailyDigest;
      const user = await User.findOneAndUpdate(
        { _id: getAuth(req).userId, status: 'active' },
        { $set: set },
        { returnDocument: 'after' },
      );
      if (!user) throw new AppError(404, 'NOT_FOUND', 'Resource not found');
      res.status(200).json({ success: true, data: { emailPrefs: emailPrefsOf(user) } });
    },
  );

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

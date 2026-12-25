// /api/v1/users: the signed-in user's own profile.
import { Router } from 'express';
import { z } from 'zod';
import { Types } from 'mongoose';
import { getAuth, requestMeta, requireAuth, roleGuard } from '../../middleware/auth.js';
import { recordUserAudit } from '../audit/audit.service.js';
import { Session } from '../auth/session.model.js';
import { Activity } from '../leads/activity.model.js';
import { Notification } from '../notifications/notification.model.js';
import { tenantContext } from '../../middleware/tenantContext.js';
import { validate } from '../../middleware/validate.js';
import {
  type AvailabilityBody,
  availabilityBody,
  type UpdateMeBody,
  updateMeBody,
} from '../team/team.schemas.js';
import type { TeamService } from '../team/team.service.js';
import { AppError } from '../../utils/AppError.js';
import { Tenant } from '../tenants/tenant.model.js';
import { User } from './user.model.js';
import { dealValueOf } from '../settings/rules.js';
import { DEMO_REFUSALS, demoBlocked } from '../demo/demoPolicy.js';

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
      Tenant.findById(auth.tenantId).select(
        'name slug timezone country currency industry settings demo',
      ),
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
          industry: tenant.industry,
          // SET-6: whether Won asks for an amount, and what it's called.
          dealValue: dealValueOf(tenant),
          // Public demo business (C8): the app shows a "data resets nightly" notice.
          demo: tenant.demo,
        },
      },
    });
  });

  // PRD §8 / blueprint §6: the signed-in user's own data, as a JSON download (data
  // portability). Their profile, preferences, sign-in sessions, notifications and a count of
  // their actions. Lead contact details belong to the business, so they are not included.
  router.get('/me/export', async (req, res) => {
    const auth = getAuth(req);
    const userId = new Types.ObjectId(auth.userId);
    // A demo account is shared by every visitor (C8): its sign-ins (with their addresses and
    // browsers) and its notifications (naming leads other visitors entered) belong to other
    // people, so a demo export leaves both out. They aren't even read.
    const shared = auth.demo === true;
    const [user, tenant, sessions, notifications, actions] = await Promise.all([
      User.findById(userId),
      Tenant.findById(auth.tenantId).select('name'),
      shared ? [] : Session.find({ userId }).sort({ createdAt: -1 }),
      shared ? [] : Notification.find({ userId }).sort({ createdAt: -1 }).limit(1_000),
      Activity.aggregate<{ _id: string; count: number }>([
        { $match: { actorId: userId } },
        { $group: { _id: '$type', count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]),
    ]);
    if (!user || !tenant) throw new AppError(404, 'NOT_FOUND', 'Resource not found');
    await recordUserAudit({
      actorId: auth.userId,
      action: 'user.export',
      target: { type: 'user', id: userId },
      ip: requestMeta(req).ip,
    });
    res.setHeader('Content-Disposition', 'attachment; filename="scoop-my-data.json"');
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      success: true,
      data: {
        exportedAt: new Date().toISOString(),
        business: tenant.name,
        profile: { ...user.toJSON(), emailPrefs: emailPrefsOf(user) },
        sessions: sessions.map((s) => s.toJSON()),
        notifications: notifications.map((n) => n.toJSON()),
        actionsByType: Object.fromEntries(actions.map((a) => [a._id, a.count])),
      },
    });
  });

  // Your own name and phone (PRD TEAM-5). Email and role are changed by an admin.
  router.patch(
    '/me',
    roleGuard('admin', 'agent'),
    demoBlocked(DEMO_REFUSALS.profile),
    validate({ body: updateMeBody }),
    async (req, res) => {
      const result = await deps.team.updateOwnProfile(
        getAuth(req),
        req.body as UpdateMeBody,
        requestMeta(req).ip,
      );
      res.status(200).json({ success: true, data: result });
    },
  );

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

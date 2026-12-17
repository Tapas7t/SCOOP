// /api/v1/leads (PRD §7). Per route: requireAuth → tenantContext → roleGuard → validate → controller.
// Agents only ever reach leads assigned to them (enforced in leads.service).
import { Router } from 'express';
import { getAuth, requireAuth, roleGuard } from '../../middleware/auth.js';
import { tenantContext } from '../../middleware/tenantContext.js';
import { validate } from '../../middleware/validate.js';
import { type IdParams, idParams } from '../auth/auth.schemas.js';
import {
  type AssignLeadsBody,
  assignLeadsBody,
  type ChangeStatusBody,
  changeStatusBody,
  type CreateLeadBody,
  createLeadBody,
  type ListActivitiesQuery,
  listActivitiesQuery,
  type ListLeadsQuery,
  listLeadsQuery,
  type LogActivityBody,
  logActivityBody,
  type UpdateLeadBody,
  updateLeadBody,
} from './leads.schemas.js';
import type { LeadsService } from './leads.service.js';
import { type ScheduleFollowUpBody, scheduleFollowUpBody } from '../followUps/followUps.schemas.js';
import type { FollowUpsService } from '../followUps/followUps.service.js';

export function createLeadsRouter(deps: {
  leads: LeadsService;
  followUps: FollowUpsService;
  accessTokenSecret: string;
}): Router {
  const { leads } = deps;
  const router = Router();
  router.use(requireAuth(deps.accessTokenSecret), tenantContext());
  const anyRole = roleGuard('admin', 'agent');
  const adminOnly = roleGuard('admin');

  router.get('/', anyRole, validate({ query: listLeadsQuery }), async (req, res) => {
    const result = await leads.list(req.query as unknown as ListLeadsQuery, getAuth(req));
    res.status(200).json({ success: true, ...result });
  });

  router.post('/', anyRole, validate({ body: createLeadBody }), async (req, res) => {
    const lead = await leads.create(req.body as CreateLeadBody, getAuth(req));
    res.status(201).json({ success: true, data: lead });
  });

  router.post('/assign', adminOnly, validate({ body: assignLeadsBody }), async (req, res) => {
    const result = await leads.assign(req.body as AssignLeadsBody, getAuth(req));
    res.status(200).json({ success: true, data: result });
  });

  router.get('/:id', anyRole, validate({ params: idParams }), async (req, res) => {
    const { id } = req.params as IdParams;
    res.status(200).json({ success: true, data: await leads.get(id, getAuth(req)) });
  });

  router.patch(
    '/:id',
    anyRole,
    validate({ params: idParams, body: updateLeadBody }),
    async (req, res) => {
      const { id } = req.params as IdParams;
      const lead = await leads.update(id, req.body as UpdateLeadBody, getAuth(req));
      res.status(200).json({ success: true, data: lead });
    },
  );

  router.delete('/:id', adminOnly, validate({ params: idParams }), async (req, res) => {
    const { id } = req.params as IdParams;
    res.status(200).json({ success: true, data: await leads.remove(id, getAuth(req)) });
  });

  router.post(
    '/:id/status',
    anyRole,
    validate({ params: idParams, body: changeStatusBody }),
    async (req, res) => {
      const { id } = req.params as IdParams;
      const lead = await leads.changeStatus(id, req.body as ChangeStatusBody, getAuth(req));
      res.status(200).json({ success: true, data: lead });
    },
  );

  router.post(
    '/:id/activities',
    anyRole,
    validate({ params: idParams, body: logActivityBody }),
    async (req, res) => {
      const { id } = req.params as IdParams;
      const result = await leads.logActivity(id, req.body as LogActivityBody, getAuth(req));
      res.status(201).json({ success: true, data: result });
    },
  );

  router.get(
    '/:id/activities',
    anyRole,
    validate({ params: idParams, query: listActivitiesQuery }),
    async (req, res) => {
      const { id } = req.params as IdParams;
      const result = await leads.listActivities(
        id,
        req.query as unknown as ListActivitiesQuery,
        getAuth(req),
      );
      res.status(200).json({ success: true, ...result });
    },
  );

  // One pending follow-up per lead: scheduling again reschedules it (PRD FUP-1).
  router.post(
    '/:id/follow-up',
    anyRole,
    validate({ params: idParams, body: scheduleFollowUpBody }),
    async (req, res) => {
      const { id } = req.params as IdParams;
      const result = await deps.followUps.schedule(
        id,
        req.body as ScheduleFollowUpBody,
        getAuth(req),
      );
      res.status(201).json({ success: true, data: result });
    },
  );

  return router;
}

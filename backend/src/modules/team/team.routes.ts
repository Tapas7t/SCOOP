// /api/v1/team: admins manage users (PRD TEAM-1..TEAM-4).
// Per route: requireAuth → tenantContext → roleGuard → validate → controller.
import { Router } from 'express';
import { getAuth, requestMeta, requireAuth, roleGuard } from '../../middleware/auth.js';
import { tenantContext } from '../../middleware/tenantContext.js';
import { validate } from '../../middleware/validate.js';
import { type IdParams, idParams } from '../auth/auth.schemas.js';
import {
  type CreateMemberBody,
  createMemberBody,
  type DeactivateBody,
  deactivateBody,
  type InviteBody,
  inviteBody,
  type ListTeamQuery,
  listTeamQuery,
  type RecentActivityQuery,
  recentActivityQuery,
  type UpdateMemberBody,
  updateMemberBody,
} from './team.schemas.js';
import type { TeamService } from './team.service.js';

export function createTeamRouter(deps: { team: TeamService; accessTokenSecret: string }): Router {
  const { team } = deps;
  const router = Router();
  router.use(requireAuth(deps.accessTokenSecret), tenantContext(), roleGuard('admin'));

  router.get('/', validate({ query: listTeamQuery }), async (req, res) => {
    const result = await team.list(req.query as unknown as ListTeamQuery);
    res.status(200).json({ success: true, ...result });
  });

  router.get('/:id', validate({ params: idParams }), async (req, res) => {
    const { id } = req.params as IdParams;
    res.status(200).json({ success: true, data: await team.get(id) });
  });

  router.get(
    '/:id/activity',
    validate({ params: idParams, query: recentActivityQuery }),
    async (req, res) => {
      const { id } = req.params as IdParams;
      const { limit } = req.query as unknown as RecentActivityQuery;
      res.status(200).json({ success: true, data: await team.recentActivity(id, limit) });
    },
  );

  router.post('/invites', validate({ body: inviteBody }), async (req, res) => {
    const result = await team.invite(req.body as InviteBody, getAuth(req), requestMeta(req).ip);
    res.status(result.resent ? 200 : 201).json({ success: true, data: result });
  });

  router.post('/members', validate({ body: createMemberBody }), async (req, res) => {
    const member = await team.createWithPassword(
      req.body as CreateMemberBody,
      getAuth(req),
      requestMeta(req).ip,
    );
    res.status(201).json({ success: true, data: member });
  });

  router.patch('/:id', validate({ params: idParams, body: updateMemberBody }), async (req, res) => {
    const { id } = req.params as IdParams;
    const member = await team.update(
      id,
      req.body as UpdateMemberBody,
      getAuth(req),
      requestMeta(req).ip,
    );
    res.status(200).json({ success: true, data: member });
  });

  router.post(
    '/:id/deactivate',
    validate({ params: idParams, body: deactivateBody }),
    async (req, res) => {
      const { id } = req.params as IdParams;
      const result = await team.deactivate(
        id,
        req.body as DeactivateBody,
        getAuth(req),
        requestMeta(req).ip,
      );
      res.status(200).json({ success: true, data: result });
    },
  );

  return router;
}

import { Router } from 'express';
import { getAuth, requireAuth, roleGuard } from '../../middleware/auth.js';
import { tenantContext } from '../../middleware/tenantContext.js';
import { validate } from '../../middleware/validate.js';
import { type IdParams, idParams } from '../auth/auth.schemas.js';
import {
  type ListFollowUpsQuery,
  listFollowUpsQuery,
  type UpdateFollowUpBody,
  updateFollowUpBody,
} from './followUps.schemas.js';
import type { FollowUpsService } from './followUps.service.js';

/** /follow-ups. Scheduling lives on the lead: POST /leads/:id/follow-up. */
export function createFollowUpsRouter(deps: {
  followUps: FollowUpsService;
  accessTokenSecret: string;
}): Router {
  const router = Router();
  router.use(requireAuth(deps.accessTokenSecret), tenantContext(), roleGuard('admin', 'agent'));

  router.get('/', validate({ query: listFollowUpsQuery }), async (req, res) => {
    const query = req.query as unknown as ListFollowUpsQuery;
    const result = await deps.followUps.list(query, getAuth(req));
    res.status(200).json({ success: true, ...result });
  });

  router.patch(
    '/:id',
    validate({ params: idParams, body: updateFollowUpBody }),
    async (req, res) => {
      const { id } = req.params as IdParams;
      const result = await deps.followUps.update(id, req.body as UpdateFollowUpBody, getAuth(req));
      res.status(200).json({ success: true, data: result });
    },
  );

  return router;
}

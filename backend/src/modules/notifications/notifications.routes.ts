import { Router } from 'express';
import { z } from 'zod';
import { getAuth, requireAuth, roleGuard } from '../../middleware/auth.js';
import { tenantContext } from '../../middleware/tenantContext.js';
import { validate } from '../../middleware/validate.js';
import { objectIdSchema } from '../auth/auth.schemas.js';
import { paginationQuery } from '../team/team.schemas.js';
import type { NotificationsService } from './notifications.service.js';

const listQuery = z.object({
  ...paginationQuery,
  unread: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});
type ListQuery = z.output<typeof listQuery>;

const readBody = z
  .object({
    ids: z.array(objectIdSchema).min(1).max(100).optional(),
    all: z.literal(true).optional(),
  })
  .refine((b) => (b.ids === undefined) !== (b.all === undefined), {
    error: 'Send either ids or all: true',
    path: ['ids'],
  });
type ReadBody = z.output<typeof readBody>;

export function createNotificationsRouter(deps: {
  notifications: NotificationsService;
  accessTokenSecret: string;
}): Router {
  const router = Router();
  router.use(requireAuth(deps.accessTokenSecret), tenantContext(), roleGuard('admin', 'agent'));

  router.get('/', validate({ query: listQuery }), async (req, res) => {
    const query = req.query as unknown as ListQuery;
    const result = await deps.notifications.list(getAuth(req).userId, query);
    res.status(200).json({ success: true, ...result });
  });

  router.post('/read', validate({ body: readBody }), async (req, res) => {
    const result = await deps.notifications.markRead(getAuth(req).userId, req.body as ReadBody);
    res.status(200).json({ success: true, data: result });
  });

  return router;
}

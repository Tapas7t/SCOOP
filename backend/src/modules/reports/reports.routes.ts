// Reports (PRD §6: GET /reports/summary). Admins only.
import { Router } from 'express';
import { getAuth, requireAuth, roleGuard } from '../../middleware/auth.js';
import { tenantContext } from '../../middleware/tenantContext.js';
import { validate } from '../../middleware/validate.js';
import type { ReportsService } from './reports.service.js';
import { summaryQuery } from './reports.schemas.js';

export function createReportsRouter(deps: {
  reports: ReportsService;
  accessTokenSecret: string;
}): Router {
  const router = Router();
  router.use(requireAuth(deps.accessTokenSecret), tenantContext(), roleGuard('admin'));

  router.get('/summary', validate({ query: summaryQuery }), async (req, res) => {
    const data = await deps.reports.summary(getAuth(req).tenantId, req.query);
    res.status(200).json({ success: true, data });
  });

  return router;
}

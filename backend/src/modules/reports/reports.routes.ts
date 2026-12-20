// Reports (PRD §6). GET /reports/me: an agent's own stats card. Admins only: /summary (the
// dashboard range), /periods, /period-detail and /trends (monthly / yearly reporting, all from
// periodReport.service) and /export.csv (the same results as CSV).
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { Types } from 'mongoose';
import { getAuth, requestMeta, requireAuth, roleGuard } from '../../middleware/auth.js';
import { tenantContext } from '../../middleware/tenantContext.js';
import { validate } from '../../middleware/validate.js';
import { errorBody } from '../../utils/AppError.js';
import { recordUserAudit } from '../audit/audit.service.js';
import { createPeriodReportService } from './periodReport.service.js';
import { agentsCsv, lostReasonsCsv, periodsCsv, sourcesCsv } from './reportsCsv.js';
import type { ReportsService } from './reports.service.js';
import {
  type PeriodDetailQuery,
  periodDetailQuery,
  type PeriodsQuery,
  periodsQuery,
  type ReportExportQuery,
  reportExportQuery,
  summaryQuery,
  type TrendsQuery,
  trendsQuery,
} from './reports.schemas.js';

export function createReportsRouter(deps: {
  reports: ReportsService;
  accessTokenSecret: string;
  /** Report CSV downloads per hour per business (its own budget; tests raise it). */
  exportsPerHour?: number;
}): Router {
  const router = Router();
  const periods = createPeriodReportService();
  router.use(requireAuth(deps.accessTokenSecret), tenantContext());
  const adminOnly = roleGuard('admin');

  router.get('/me', roleGuard('agent'), async (req, res) => {
    const auth = getAuth(req);
    const data = await deps.reports.myStats(auth.tenantId, auth.userId);
    res.status(200).json({ success: true, data });
  });

  router.get(
    '/summary',
    roleGuard('admin'),
    validate({ query: summaryQuery }),
    async (req, res) => {
      const data = await deps.reports.summary(getAuth(req).tenantId, req.query);
      res.status(200).json({ success: true, data });
    },
  );

  router.get('/periods', adminOnly, validate({ query: periodsQuery }), async (req, res) => {
    const query = req.query as unknown as PeriodsQuery;
    const data = await periods.periods(getAuth(req).tenantId, query);
    res.status(200).json({ success: true, data });
  });

  router.get(
    '/period-detail',
    adminOnly,
    validate({ query: periodDetailQuery }),
    async (req, res) => {
      const query = req.query as unknown as PeriodDetailQuery;
      const data = await periods.detail(getAuth(req).tenantId, query);
      res.status(200).json({ success: true, data });
    },
  );

  router.get('/trends', adminOnly, validate({ query: trendsQuery }), async (req, res) => {
    const query = req.query as unknown as TrendsQuery;
    const data = await periods.trends(getAuth(req).tenantId, query);
    res.status(200).json({ success: true, data });
  });

  router.get(
    '/export.csv',
    adminOnly,
    rateLimit({
      windowMs: 3_600_000,
      limit: deps.exportsPerHour ?? 5,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      keyGenerator: (req) => `report-exports:${getAuth(req).tenantId}`,
      handler: (_req, res) => {
        res
          .status(429)
          .json(
            errorBody(
              'RATE_LIMIT_EXCEEDED',
              'Too many report downloads this hour. Try again later.',
            ),
          );
      },
    }),
    validate({ query: reportExportQuery }),
    async (req, res) => {
      const auth = getAuth(req);
      const q = req.query as unknown as ReportExportQuery;
      let csv: string;
      let span: string;
      if (q.report === 'periods') {
        const report = await periods.periods(auth.tenantId, {
          granularity: q.granularity ?? 'month',
          from: q.from ?? '',
          to: q.to ?? '',
          agentId: q.agentId,
        });
        csv = periodsCsv(report);
        span = `${report.from}_${report.to}`;
      } else {
        const detail = await periods.detail(auth.tenantId, {
          period: q.period ?? '',
          agentId: q.agentId,
        });
        csv = (
          q.report === 'agents' ? agentsCsv : q.report === 'sources' ? sourcesCsv : lostReasonsCsv
        )(detail);
        span = detail.period;
      }
      await recordUserAudit({
        actorId: auth.userId,
        action: 'reports.export',
        target: { type: 'tenant', id: new Types.ObjectId(auth.tenantId) },
        meta: { filters: { ...q } },
        ip: requestMeta(req).ip,
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="scoop-report-${q.report}-${span}.csv"`,
      );
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(`\uFEFF${csv}`);
    },
  );

  return router;
}

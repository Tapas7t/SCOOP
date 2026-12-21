// /api/v1/leads (PRD §7). Per route: requireAuth → tenantContext → roleGuard → validate → controller.
// Agents only ever reach leads assigned to them (enforced in leads.service).
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { Types } from 'mongoose';
import { getAuth, requestMeta, requireAuth, roleGuard } from '../../middleware/auth.js';
import { errorBody } from '../../utils/AppError.js';
import { recordUserAudit } from '../audit/audit.service.js';
import { exportLeadsCsv } from './leadsExport.js';
import { tenantContext } from '../../middleware/tenantContext.js';
import { validate } from '../../middleware/validate.js';
import { type IdParams, idParams } from '../auth/auth.schemas.js';
import {
  type AssignLeadsBody,
  assignLeadsBody,
  type ChangeStatusBody,
  changeStatusBody,
  type CreateLeadBody,
  type ExportLeadsQuery,
  exportLeadsQuery,
  createLeadBody,
  type ListActivitiesQuery,
  listActivitiesQuery,
  type ListLeadsQuery,
  listLeadsQuery,
  type EditNoteBody,
  editNoteBody,
  type LogActivityBody,
  logActivityBody,
  type NoteParams,
  noteParams,
  type UpdateLeadBody,
  updateLeadBody,
} from './leads.schemas.js';
import type { LeadsService } from './leads.service.js';
import { type ScheduleFollowUpBody, scheduleFollowUpBody } from '../followUps/followUps.schemas.js';
import type { FollowUpsService } from '../followUps/followUps.service.js';

function exportRateLimiter(perHour: number) {
  return rateLimit({
    windowMs: 3_600_000,
    limit: perHour,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `exports:${getAuth(req).tenantId}`,
    handler: (_req, res) => {
      res
        .status(429)
        .json(errorBody('RATE_LIMIT_EXCEEDED', 'Too many exports this hour. Try again later.'));
    },
  });
}

/**
 * The export's filters as the audit log may keep them (PRD §8, audit L1): ids, enums and dates
 * as they are, but never the free-text search, which is often a phone number, an email or a
 * name. The log still shows that a search narrowed the export, and what kind of search it was.
 */
export function auditableFilters(query: ExportLeadsQuery): Record<string, unknown> {
  const { search, ...rest } = query;
  if (search === undefined || search === '') return { ...rest };
  const kind = search.includes('@')
    ? 'email'
    : /^[+\d][\d\s()-]{5,}$/.test(search)
      ? 'phone'
      : 'text';
  return { ...rest, search: { used: true, kind } };
}
export function createLeadsRouter(deps: {
  leads: LeadsService;
  followUps: FollowUpsService;
  accessTokenSecret: string;
  /** PRD §8: 5 exports per hour per business. Tests raise it. */
  exportsPerHour?: number;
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

  // REP-6: CSV of the filtered leads. Before '/:id' so "export" isn't read as an id.
  router.get(
    '/export',
    adminOnly,
    exportRateLimiter(deps.exportsPerHour ?? 5),
    validate({ query: exportLeadsQuery }),
    async (req, res) => {
      const auth = getAuth(req);
      const query = req.query as unknown as ExportLeadsQuery;
      const { count } = await exportLeadsCsv(query, auth, res);
      await recordUserAudit({
        actorId: auth.userId,
        action: 'leads.export',
        target: { type: 'tenant', id: new Types.ObjectId(auth.tenantId) },
        meta: { filters: auditableFilters(query), rows: count },
        ip: requestMeta(req).ip,
      });
      // Only now: the client never sees a complete download that wasn't audited.
      res.end();
    },
  );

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

  // PRD §8: erase the lead's personal data on request. Admins only, audited (ids only).
  router.post('/:id/erase', adminOnly, validate({ params: idParams }), async (req, res) => {
    const { id } = req.params as IdParams;
    const auth = getAuth(req);
    const lead = await leads.erase(id, auth);
    await recordUserAudit({
      actorId: auth.userId,
      action: 'lead.erase',
      target: { type: 'lead', id: new Types.ObjectId(id) },
      ip: requestMeta(req).ip,
    });
    res.status(200).json({ success: true, data: lead });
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

  // Edit a note (its author, first 15 minutes) or delete it (author in that window, or any admin).
  // Audited with ids only: the note text never goes into the audit log.
  router.patch(
    '/:id/activities/:activityId/note',
    anyRole,
    validate({ params: noteParams, body: editNoteBody }),
    async (req, res) => {
      const { id, activityId } = req.params as NoteParams;
      const auth = getAuth(req);
      const result = await leads.editNote(id, activityId, req.body as EditNoteBody, auth);
      await recordUserAudit({
        actorId: auth.userId,
        action: 'lead.note_edit',
        target: { type: 'lead', id: new Types.ObjectId(id) },
        meta: { activityId },
        ip: requestMeta(req).ip,
      });
      res.status(200).json({ success: true, data: result });
    },
  );

  router.delete(
    '/:id/activities/:activityId/note',
    anyRole,
    validate({ params: noteParams }),
    async (req, res) => {
      const { id, activityId } = req.params as NoteParams;
      const auth = getAuth(req);
      const result = await leads.deleteNote(id, activityId, auth);
      await recordUserAudit({
        actorId: auth.userId,
        action: 'lead.note_delete',
        target: { type: 'lead', id: new Types.ObjectId(id) },
        meta: { activityId },
        ip: requestMeta(req).ip,
      });
      res.status(200).json({ success: true, data: result });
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

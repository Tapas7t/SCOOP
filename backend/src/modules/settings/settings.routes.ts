// Business settings (PRD §4.10), admins only:
//   SET-1 name, time zone, default phone country, currency
//   SET-2 lead sources and lost reasons (renaming an entry never rewrites existing leads)
//   SET-3 default open-lead cap and the response-time rules (SLA-1..SLA-4)
//   SET-4 delete the business: type its name to confirm → soft delete, purged after 30 days.
// Every change is audited with before / after values.
import { Router } from 'express';
import { z } from 'zod';
import { getAuth, requestMeta, requireAuth, roleGuard } from '../../middleware/auth.js';
import { tenantContext } from '../../middleware/tenantContext.js';
import { validate } from '../../middleware/validate.js';
import { AppError } from '../../utils/AppError.js';
import { recordUserAudit } from '../audit/audit.service.js';
import { disconnectTenant } from '../../realtime/hub.js';
import { logger } from '../../utils/logger.js';
import { REFRESH_COOKIE_NAME, REFRESH_COOKIE_PATH } from '../auth/auth.config.js';
import { Session } from '../auth/session.model.js';
import { HHMM, isTimeZone, Tenant, type TenantDocument } from '../tenants/tenant.model.js';
import { dealValueOf, rulesOf } from './rules.js';
import { DEMO_REFUSALS, demoBlocked } from '../demo/demoPolicy.js';

const hhmm = z.string().regex(HHMM, { error: 'Use 24-hour time, e.g. 09:30' });
const rulesBody = z
  .object({
    firstContactHours: z.number().int().min(1).max(72).optional(),
    staleDays: z.number().int().min(1).max(90).optional(),
    autoReassign: z
      .object({
        enabled: z.boolean().optional(),
        afterHours: z.number().int().min(1).max(72).optional(),
      })
      .strict()
      .optional(),
    workingHours: z
      .object({
        days: z
          .array(z.number().int().min(0).max(6))
          .min(1, { error: 'Pick at least one working day' })
          .max(7)
          .optional(),
        start: hhmm.optional(),
        end: hhmm.optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

/** A list entry: trimmed, 1–60 characters. Duplicates (any case) are refused. */
const listOf = (max: number, label: string) =>
  z
    .array(z.string().trim().min(1, { error: 'Entries cannot be empty' }).max(60))
    .max(max, { error: `At most ${String(max)} ${label}` })
    .refine((items) => new Set(items.map((i) => i.toLowerCase())).size === items.length, {
      error: `Each of the ${label} must be different`,
    });

const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

const updateSettingsBody = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    timezone: z
      .string()
      .refine(isTimeZone, { error: 'Must be an IANA time zone, e.g. Asia/Kolkata' })
      .optional(),
    /** Default country for phone numbers without a +code (ISO 3166-1 alpha-2). */
    country: z
      .string()
      .regex(/^[A-Z]{2}$/, { error: 'Use a 2-letter country code, e.g. IN' })
      .optional(),
    currency: z
      .string()
      .refine((c) => CURRENCIES.has(c), { error: 'Use a 3-letter currency code, e.g. INR' })
      .optional(),
    leadSources: listOf(50, 'lead sources').optional(),
    lostReasons: listOf(30, 'lost reasons')
      .refine((r) => r.length > 0, { error: 'Keep at least one lost reason' })
      .optional(),
    /** Default open-lead cap per agent; null = no cap. User.leadCap overrides it. */
    openLeadCap: z.number().int().min(0).max(10_000).nullable().optional(),
    rules: rulesBody.optional(),
    /** SET-6: the amount recorded on Won leads; off = no amounts anywhere. */
    dealValue: z
      .object({
        enabled: z.boolean().optional(),
        label: z
          .string()
          .trim()
          .min(1, { error: 'Enter a name, e.g. Deal value' })
          .max(40, { error: 'At most 40 characters' })
          .optional(),
      })
      .strict()
      .refine((d) => Object.keys(d).length > 0, { error: 'Nothing to update' })
      .optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { error: 'Nothing to update' });
type UpdateSettingsBody = z.output<typeof updateSettingsBody>;

const deleteBusinessBody = z.object({ confirmName: z.string().max(200) }).strict();
type DeleteBusinessBody = z.output<typeof deleteBusinessBody>;

/** The editable fields, for the audit's before / after. */
function auditable(tenant: TenantDocument) {
  return {
    name: tenant.name,
    timezone: tenant.timezone,
    country: tenant.country,
    currency: tenant.currency,
    leadSources: [...(tenant.settings?.leadSources ?? [])],
    lostReasons: [...(tenant.settings?.lostReasons ?? [])],
    openLeadCap: tenant.settings?.openLeadCap ?? null,
    rules: rulesOf(tenant.settings),
    dealValue: dealValueOf(tenant),
  };
}

function settingsView(tenant: TenantDocument) {
  return {
    name: tenant.name,
    timezone: tenant.timezone,
    country: tenant.country,
    currency: tenant.currency,
    leadSources: tenant.settings?.leadSources ?? [],
    lostReasons: tenant.settings?.lostReasons ?? [],
    openLeadCap: tenant.settings?.openLeadCap ?? null,
    rules: rulesOf(tenant.settings),
    industry: tenant.industry,
    dealValue: dealValueOf(tenant),
  };
}

export function createSettingsRouter(deps: { accessTokenSecret: string }): Router {
  const router = Router();
  router.use(requireAuth(deps.accessTokenSecret), tenantContext(), roleGuard('admin'));

  router.get('/', async (req, res) => {
    const tenant = await Tenant.findById(getAuth(req).tenantId).orFail();
    res.status(200).json({ success: true, data: settingsView(tenant) });
  });

  router.patch('/', validate({ body: updateSettingsBody }), async (req, res) => {
    const auth = getAuth(req);
    const body = req.body as UpdateSettingsBody;
    const tenant = await Tenant.findById(auth.tenantId).orFail();
    const before = auditable(tenant);
    if (body.name !== undefined) tenant.name = body.name;
    if (body.timezone !== undefined) tenant.timezone = body.timezone;
    if (body.country !== undefined) tenant.country = body.country;
    if (body.currency !== undefined) tenant.currency = body.currency;
    if (body.leadSources !== undefined) tenant.set('settings.leadSources', body.leadSources);
    if (body.lostReasons !== undefined) tenant.set('settings.lostReasons', body.lostReasons);
    if (body.openLeadCap !== undefined) tenant.set('settings.openLeadCap', body.openLeadCap);
    if (body.dealValue?.enabled !== undefined) {
      tenant.set('settings.dealValue.enabled', body.dealValue.enabled);
    }
    if (body.dealValue?.label !== undefined) {
      tenant.set('settings.dealValue.label', body.dealValue.label);
    }
    if (body.rules) {
      // Merge onto the current values (also upgrades a legacy boolean autoReassign).
      const next = rulesOf(tenant.settings);
      const r = body.rules;
      const merged = {
        firstContactHours: r.firstContactHours ?? next.firstContactHours,
        staleDays: r.staleDays ?? next.staleDays,
        autoReassign: { ...next.autoReassign, ...r.autoReassign },
        workingHours: {
          ...next.workingHours,
          ...r.workingHours,
          ...(r.workingHours?.days ? { days: [...new Set(r.workingHours.days)].sort() } : {}),
        },
      };
      if (merged.workingHours.end <= merged.workingHours.start) {
        throw new AppError(400, 'VALIDATION_ERROR', 'The working day must end after it starts', {
          'rules.workingHours.end': ['Must be after the start time'],
        });
      }
      tenant.set('settings.firstContactHours', merged.firstContactHours);
      tenant.set('settings.staleDays', merged.staleDays);
      tenant.set('settings.autoReassign', merged.autoReassign);
      tenant.set('settings.workingHours', merged.workingHours);
    }
    await tenant.save();
    const after = auditable(tenant);
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const field of Object.keys(body) as (keyof typeof after)[]) {
      if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) {
        changes[field] = { from: before[field], to: after[field] };
      }
    }
    if (Object.keys(changes).length > 0) {
      await recordUserAudit({
        actorId: auth.userId,
        action: 'settings.update',
        target: { type: 'tenant', id: tenant._id },
        meta: changes,
        ip: requestMeta(req).ip,
      });
    }
    res.status(200).json({ success: true, data: settingsView(tenant) });
  });

  // SET-4. The typed name must match (spaces at the ends and letter case are ignored). Every
  // session ends at once; the purge job deletes the data 30 days later.
  router.post(
    '/delete-business',
    demoBlocked(DEMO_REFUSALS.deleteBusiness),
    validate({ body: deleteBusinessBody }),
    async (req, res) => {
      const auth = getAuth(req);
      const { confirmName } = req.body as DeleteBusinessBody;
      const tenant = await Tenant.findById(auth.tenantId).orFail();
      if (confirmName.trim().toLowerCase() !== tenant.name.trim().toLowerCase()) {
        throw new AppError(400, 'CONFIRM_TEXT_MISMATCH', 'Type the business name exactly', {
          confirmName: ['Does not match the business name'],
        });
      }
      tenant.status = 'deleted';
      tenant.deletedAt = new Date();
      await tenant.save();
      // Inside this business's tenant context (set by tenantContext()).
      const revoked = await Session.deleteMany({});
      disconnectTenant(tenant.id);
      await recordUserAudit({
        actorId: auth.userId,
        action: 'tenant.delete',
        target: { type: 'tenant', id: tenant._id },
        meta: { sessionsRevoked: revoked.deletedCount, purgeAfterDays: 30 },
        ip: requestMeta(req).ip,
      });
      logger.info('Business deleted by its admin; purge in 30 days', { tenantId: tenant.id });
      res.clearCookie(REFRESH_COOKIE_NAME, { path: REFRESH_COOKIE_PATH });
      res.status(200).json({
        success: true,
        data: { deletedAt: tenant.deletedAt.toISOString(), purgeAfterDays: 30 },
      });
    },
  );

  return router;
}

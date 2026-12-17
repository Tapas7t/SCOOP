// Business settings (PRD §4.10). Read, the default open-lead cap per agent (SET-3) and the
// response-time rules (SLA-1..SLA-4). Lists get their editors in the settings phase.
import { Router } from 'express';
import { z } from 'zod';
import { getAuth, requestMeta, requireAuth, roleGuard } from '../../middleware/auth.js';
import { tenantContext } from '../../middleware/tenantContext.js';
import { validate } from '../../middleware/validate.js';
import { AppError } from '../../utils/AppError.js';
import { recordUserAudit } from '../audit/audit.service.js';
import { HHMM, Tenant, type TenantDocument } from '../tenants/tenant.model.js';
import { rulesOf } from './rules.js';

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

const updateSettingsBody = z
  .object({
    /** Default open-lead cap per agent; null = no cap. User.leadCap overrides it. */
    openLeadCap: z.number().int().min(0).max(10_000).nullable().optional(),
    rules: rulesBody.optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { error: 'Nothing to update' });
type UpdateSettingsBody = z.output<typeof updateSettingsBody>;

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
    const before = {
      openLeadCap: tenant.settings?.openLeadCap ?? null,
      rules: rulesOf(tenant.settings),
    };
    if (body.openLeadCap !== undefined) tenant.set('settings.openLeadCap', body.openLeadCap);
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
    const after = {
      openLeadCap: tenant.settings?.openLeadCap ?? null,
      rules: rulesOf(tenant.settings),
    };
    await recordUserAudit({
      actorId: auth.userId,
      action: 'settings.update',
      target: { type: 'tenant', id: tenant._id },
      meta: {
        ...(body.openLeadCap !== undefined
          ? { openLeadCap: { from: before.openLeadCap, to: after.openLeadCap } }
          : {}),
        ...(body.rules ? { rules: { from: before.rules, to: after.rules } } : {}),
      },
      ip: requestMeta(req).ip,
    });
    res.status(200).json({ success: true, data: settingsView(tenant) });
  });

  return router;
}

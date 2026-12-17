// Business settings (PRD §4.10). For now: read, and the distribution setting the default
// open-lead cap per agent (SET-3). Lists and rules get their editors in the settings phase.
import { Router } from 'express';
import { z } from 'zod';
import { getAuth, requestMeta, requireAuth, roleGuard } from '../../middleware/auth.js';
import { tenantContext } from '../../middleware/tenantContext.js';
import { validate } from '../../middleware/validate.js';
import { recordUserAudit } from '../audit/audit.service.js';
import { Tenant, type TenantDocument } from '../tenants/tenant.model.js';

const updateSettingsBody = z
  .object({
    /** Default open-lead cap per agent; null = no cap. User.leadCap overrides it. */
    openLeadCap: z.number().int().min(0).max(10_000).nullable().optional(),
  })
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
    const before = tenant.settings?.openLeadCap ?? null;
    if (body.openLeadCap !== undefined) tenant.set('settings.openLeadCap', body.openLeadCap);
    await tenant.save();
    await recordUserAudit({
      actorId: auth.userId,
      action: 'settings.update',
      target: { type: 'tenant', id: tenant._id },
      meta: { openLeadCap: { from: before, to: tenant.settings?.openLeadCap ?? null } },
      ip: requestMeta(req).ip,
    });
    res.status(200).json({ success: true, data: settingsView(tenant) });
  });

  return router;
}

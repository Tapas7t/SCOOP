// Runs the rest of the request inside runWithTenant() with the tenant from the verified token
// (PRD §5 rule 1: tenantId comes only from the JWT). Blocks suspended businesses (AUTH-9).
import type { RequestHandler } from 'express';
import { runWithTenant } from '../db/tenantContext.js';
import { Tenant } from '../modules/tenants/tenant.model.js';
import { AppError } from '../utils/AppError.js';

export function tenantContext(): RequestHandler {
  return async (req, _res, next) => {
    const auth = req.auth;
    if (auth === undefined) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');

    const tenant = await Tenant.findById(auth.tenantId).select('status').lean();
    if (!tenant || tenant.status === 'deleted') {
      throw new AppError(401, 'TOKEN_INVALID', 'Access token is invalid');
    }
    if (tenant.status === 'suspended') {
      throw new AppError(
        403,
        'TENANT_SUSPENDED',
        'This business account is suspended. Contact support.',
      );
    }

    // next() runs inside the AsyncLocalStorage scope, so every handler after this one (and all
    // their async work) sees the tenant context.
    await runWithTenant({ tenantId: auth.tenantId, userId: auth.userId, role: auth.role }, () => {
      next();
    });
  };
}

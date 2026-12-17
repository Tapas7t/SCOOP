// Runs the rest of the request inside runWithTenant() with the tenant from the verified token
// (PRD §5 rule 1: tenantId comes only from the JWT). Blocks suspended businesses (AUTH-9) and
// users who are no longer active.
import type { RequestHandler } from 'express';
import { runWithTenant } from '../db/tenantContext.js';
import { Tenant } from '../modules/tenants/tenant.model.js';
import { User } from '../modules/users/user.model.js';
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

    // The token is valid for up to 15 minutes; the database says whether the user may still act
    // now. A deactivated user is shut out at once, and a role change applies on the next request.
    const ctx = { tenantId: auth.tenantId, userId: auth.userId, role: auth.role };
    const user = await runWithTenant(ctx, () =>
      User.findById(auth.userId).select('status role').lean(),
    );
    if (user?.status !== 'active') {
      throw new AppError(401, 'TOKEN_INVALID', 'Access token is invalid');
    }
    auth.role = user.role;

    // next() runs inside the AsyncLocalStorage scope, so every handler after this one (and all
    // their async work) sees the tenant context.
    await runWithTenant({ ...ctx, role: user.role }, () => {
      next();
    });
  };
}

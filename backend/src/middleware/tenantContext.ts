// Runs the rest of the request inside runWithTenant() with the tenant from the verified token
// (PRD §5 rule 1: tenantId comes only from the JWT). Blocks suspended businesses (AUTH-9) and
// users who are no longer active.
import type { Request, RequestHandler } from 'express';
import { runWithTenant } from '../db/tenantContext.js';
import { liveSessionExists } from '../modules/auth/sessionCheck.js';
import { Tenant } from '../modules/tenants/tenant.model.js';
import { User } from '../modules/users/user.model.js';
import { AppError } from '../utils/AppError.js';

const ALLOWED_BEFORE_PASSWORD_CHANGE = new Set([
  'GET /api/v1/users/me',
  'POST /api/v1/auth/change-password',
]);

function routeKey(req: Request): string {
  return `${req.method} ${(req.baseUrl + req.path).replace(/\/+$/, '')}`;
}

export function tenantContext(): RequestHandler {
  return async (req, _res, next) => {
    const auth = req.auth;
    if (auth === undefined) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');

    const tenant = await Tenant.findById(auth.tenantId).select('status demo').lean();
    // pending / rejected businesses never get tokens (login refuses them); refuse anyway.
    if (!tenant || (tenant.status !== 'active' && tenant.status !== 'suspended')) {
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
    // The token's session must still be live too (M1): logout, signing a device out, password
    // reset or change and theft detection delete sessions, and that ends their access tokens at
    // once. Both reads run in this tenant's scope, in parallel.
    const ctx = { tenantId: auth.tenantId, userId: auth.userId, role: auth.role };
    const [user, sessionLive] = await runWithTenant(ctx, () =>
      Promise.all([
        User.findById(auth.userId).select('status role mustChangePassword').lean(),
        liveSessionExists(auth.sessionId, auth.userId),
      ]),
    );
    if (user?.status !== 'active') {
      throw new AppError(401, 'TOKEN_INVALID', 'Access token is invalid');
    }
    // Answered as an expired token: the app then tries its refresh, which fails for a session
    // that is gone, and shows the sign-in page.
    if (!sessionLive) throw new AppError(401, 'TOKEN_EXPIRED', 'Access token expired');
    // TEAM-6: someone on a temporary password may only read their profile and change it.
    if (user.mustChangePassword && !ALLOWED_BEFORE_PASSWORD_CHANGE.has(routeKey(req))) {
      throw new AppError(
        403,
        'PASSWORD_CHANGE_REQUIRED',
        'Set a new password before you continue.',
      );
    }
    auth.role = user.role;
    // Public demo (C8): the routes demo accounts may not use carry demoBlocked(), which reads this.
    // Businesses created before the flag existed have no value (lean skips defaults): not a demo.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-boolean-literal-compare -- may be undefined at runtime
    auth.demo = tenant.demo === true;

    // next() runs inside the AsyncLocalStorage scope, so every handler after this one (and all
    // their async work) sees the tenant context.
    await runWithTenant({ ...ctx, role: user.role }, () => {
      next();
    });
  };
}

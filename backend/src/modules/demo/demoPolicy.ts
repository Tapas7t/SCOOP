// Public demo businesses (zero-cost deployment, C8): what demo accounts may not do, and the
// demo's size caps. A business is a demo only when Tenant.demo is true, which only the demo seed
// sets (never the API).
//
// Restrictions are attached to the routes themselves (demoBlocked), right after the route's
// auth and before its validation. They don't depend on how the URL was spelled: Express matches
// paths without regard to letter case or a trailing slash, and a guard on the route runs for
// every spelling (and every alias) that reaches it. tenantContext() records whether the
// business is a demo; a guard placed before it fails closed. Platform-owner routes are not
// affected.
import type { RequestHandler } from 'express';
import type { Types } from 'mongoose';
import { AppError } from '../../utils/AppError.js';
import { Tenant } from '../tenants/tenant.model.js';

/** RFC 2606 reserves .invalid: these addresses can never receive email. */
export const DEMO_EMAIL_DOMAIN = 'demo.invalid';
export const DEMO_MAX_LEADS = 2_000;
export const DEMO_MAX_IMPORT_ROWS = 500;

export function isDemoEmail(email: string | null | undefined): boolean {
  return typeof email === 'string' && email.toLowerCase().endsWith(`@${DEMO_EMAIL_DOMAIN}`);
}

/** What demo accounts are told, one message per restricted action. */
export const DEMO_REFUSALS = {
  invite: 'The demo can’t invite people.',
  addMember: 'The demo can’t add team members.',
  editMember: 'The demo can’t change names, contact details or roles.',
  deactivate: 'The demo can’t deactivate team members.',
  profile: 'The demo can’t change profile details.',
  password: 'The demo can’t change passwords.',
  deleteBusiness: 'The demo business can’t be deleted.',
  sessions: 'Demo accounts are shared, so their sign-ins aren’t listed or managed here.',
} as const;

/**
 * Refuses the route in a demo business (403 DEMO_RESTRICTED). With `onlyFields`, refuses only a
 * body that sets one of them (the rest of the route stays usable). Must come after
 * tenantContext(); placed before it, it refuses everyone rather than let a demo through.
 */
export function demoBlocked(message: string, onlyFields?: readonly string[]): RequestHandler {
  return (req, _res, next) => {
    const demo = req.auth?.demo;
    if (demo === undefined) {
      throw new Error('demoBlocked() must run after tenantContext()');
    }
    if (!demo) {
      next();
      return;
    }
    if (onlyFields !== undefined) {
      const body: unknown = req.body;
      const sets =
        typeof body === 'object' &&
        body !== null &&
        onlyFields.some((field) => Object.hasOwn(body, field));
      if (!sets) {
        next();
        return;
      }
    }
    throw new AppError(403, 'DEMO_RESTRICTED', message);
  };
}

export async function isDemoTenant(tenantId: Types.ObjectId | string): Promise<boolean> {
  return (await Tenant.exists({ _id: tenantId, demo: true })) !== null;
}

/**
 * Adds n to the business's lead count, refusing when a demo business would pass
 * DEMO_MAX_LEADS. One conditional update, so concurrent creates and imports can't overshoot.
 * Inside a transaction, the refusal rolls the whole write back.
 */
export async function addLeadUsage(tenantId: Types.ObjectId | string, n: number): Promise<void> {
  if (n <= 0) return;
  const result = await Tenant.updateOne(
    {
      _id: tenantId,
      $or: [{ demo: { $ne: true } }, { 'usage.leads': { $lte: DEMO_MAX_LEADS - n } }],
    },
    { $inc: { 'usage.leads': n } },
  );
  if (result.matchedCount === 0 && (await isDemoTenant(tenantId))) {
    throw new AppError(
      400,
      'DEMO_LIMIT',
      `The demo holds at most ${DEMO_MAX_LEADS.toLocaleString('en-IN')} leads. Delete some first.`,
    );
  }
}

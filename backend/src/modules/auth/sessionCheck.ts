// M1: an access token is honoured only while the sign-in session it was issued for (its `sid`
// claim) is live. Revoking means deleting the session (logout, signing a device out, password
// reset or change, refresh-token theft, deactivation, suspension), so this one check makes every
// revocation apply to access tokens at once, on every instance.
import { Types } from 'mongoose';
import { Session } from './session.model.js';

/**
 * True when the session exists, belongs to `userId` and has not expired. Must run in the
 * caller's tenant context: the tenant scope then also refuses another business's session.
 * One lookup on the _id (primary-key) index: one key, one document.
 */
export async function liveSessionExists(sessionId: string, userId: string): Promise<boolean> {
  if (!Types.ObjectId.isValid(sessionId) || !Types.ObjectId.isValid(userId)) return false;
  const filter: Record<string, unknown> = {
    _id: new Types.ObjectId(sessionId),
    userId: new Types.ObjectId(userId),
    expiresAt: { $gt: new Date() },
  };
  // Pinned to the _id index: with the tenant scope's tenantId added, the planner may otherwise
  // pick {tenantId, userId} and walk every session of the user.
  const found = await Session.findOne(filter).select('_id').hint({ _id: 1 }).lean();
  return found !== null;
}

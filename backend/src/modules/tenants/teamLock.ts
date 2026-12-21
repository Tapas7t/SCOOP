// Serialises changes to who can act and who can hold leads, within one business.
//
// MongoDB transactions use snapshot isolation: two transactions that each read "another admin is
// still active" and then write *different* documents both commit (write skew). Every such
// change therefore first writes the same document, the business's rotation counter: the second
// transaction hits a write conflict, the driver retries it from the start, and its re-read sees
// the first one's result. Used by:
// - demoting or deactivating an admin (never leave a business without an active admin);
// - deactivating a user and handing over their leads;
// - assigning leads to a named agent, and round-robin distribution (never to an agent who was
//   deactivated meanwhile).
// The counter is the one distribution already claimed (rrRevision), so all of these share one
// lock. Transactions here are short, so the extra contention is negligible.
import { getTenantContext } from '../../db/tenantContext.js';
import { inTransactionNow } from '../../db/transaction.js';
import { Tenant } from './tenant.model.js';

export async function lockTeam(): Promise<void> {
  if (!inTransactionNow()) throw new Error('lockTeam() must run inside inTransaction()');
  const ctx = getTenantContext();
  if (ctx === undefined) throw new Error('lockTeam() must run inside runWithTenant()');
  await Tenant.updateOne({ _id: ctx.tenantId }, { $inc: { rrRevision: 1 } });
}

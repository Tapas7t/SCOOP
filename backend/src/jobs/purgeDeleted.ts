// Purge job (PRD SET-4, §8 data retention). Daily:
//   1. Businesses deleted by their admin more than 30 days ago: every document that carries
//      their tenantId (in every collection), then the business itself.
//   2. Leads soft-deleted more than 30 days ago, with their activities and follow-ups.
// Uses the raw collections: this is system work across businesses, and must not be blocked or
// reshaped by the tenantScope plugin. Each step is idempotent, so a failed run just retries.
//
// Platform-owner audit entries are kept (audit M3): they record what the platform did to the
// business (approve, suspend, restore…), hold ids and flags only, never personal data
// (auditLog.model.ts), and are the platform's own record, not the business's data. The
// business's own entries (its admins' actions) are purged with it. A final system entry
// records the purge itself.
import mongoose, { Types } from 'mongoose';
import { AuditLog } from '../modules/audit/auditLog.model.js';
import { Activity } from '../modules/leads/activity.model.js';
import { FollowUp } from '../modules/followUps/followUp.model.js';
import { Lead } from '../modules/leads/lead.model.js';
import { Tenant } from '../modules/tenants/tenant.model.js';
import { logger } from '../utils/logger.js';

export const PURGE_AFTER_DAYS = 30;
const DAY_MS = 86_400_000;

/** Collections holding tenant data: every registered model whose schema has a tenantId. */
function tenantCollections() {
  return mongoose
    .modelNames()
    .map((name) => mongoose.model(name))
    .filter((model) => 'tenantId' in model.schema.paths);
}

export async function purgeDeletedBusinesses(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - PURGE_AFTER_DAYS * DAY_MS);
  const due = await Tenant.collection
    .find({ status: 'deleted', deletedAt: { $lte: cutoff } }, { projection: { _id: 1 } })
    .toArray();
  for (const { _id } of due) {
    const tenantId = new Types.ObjectId(String(_id));
    let documents = 0;
    for (const model of tenantCollections()) {
      const filter =
        model.collection.collectionName === AuditLog.collection.collectionName
          ? { tenantId, actorType: { $ne: 'platform' } }
          : { tenantId };
      const result = await model.collection.deleteMany(filter);
      documents += result.deletedCount;
    }
    const removed = await Tenant.collection.deleteOne({ _id: tenantId, status: 'deleted' });
    if (removed.deletedCount === 1) {
      await AuditLog.collection.insertOne({
        tenantId,
        actorType: 'system',
        actorId: null,
        action: 'tenant.purge',
        target: { type: 'tenant', id: tenantId },
        meta: { documents, purgeAfterDays: PURGE_AFTER_DAYS },
        ip: null,
        createdAt: new Date(),
      });
    }
    logger.info('Deleted business purged', { tenantId: tenantId.toString(), documents });
  }
  return due.length;
}

export async function purgeDeletedLeads(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - PURGE_AFTER_DAYS * DAY_MS);
  let purged = 0;
  // Batches keep each $in small on a business that deleted many leads at once.
  for (;;) {
    const batch = await Lead.collection
      .find({ isDeleted: true, deletedAt: { $lte: cutoff } }, { projection: { _id: 1 } })
      .limit(1_000)
      .toArray();
    if (batch.length === 0) break;
    const ids = batch.map((l) => l._id);
    await Activity.collection.deleteMany({ leadId: { $in: ids } });
    await FollowUp.collection.deleteMany({ leadId: { $in: ids } });
    const result = await Lead.collection.deleteMany({ _id: { $in: ids }, isDeleted: true });
    purged += result.deletedCount;
  }
  return purged;
}

export async function runPurgeJob(now = new Date()): Promise<number> {
  const businesses = await purgeDeletedBusinesses(now);
  const leads = await purgeDeletedLeads(now);
  return businesses + leads;
}

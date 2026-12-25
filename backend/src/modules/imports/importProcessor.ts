// Runs one import that a worker has claimed (importWorker.ts), in batches of 500 rows.
//
// Each batch is one transaction: its leads, their history and assignment, the rows it reports,
// the counts, and `counts.processed`, which is the point a later run continues from. So a batch
// either landed completely or not at all, and running an import again never repeats one.
// The same transaction checks the claim: a worker whose lease was taken over can't commit.
import { setImmediate as nextTurn } from 'node:timers/promises';
import mongoose, { type Types } from 'mongoose';
import {
  afterCommit,
  inTransaction,
  isDuplicateKeyError,
  supportsTransactions,
} from '../../db/transaction.js';
import { emitToUser, leadsChanged } from '../../realtime/hub.js';
import { logger } from '../../utils/logger.js';
import { addLeadUsage } from '../demo/demoPolicy.js';
import { distributeLeads } from '../distribution/distribution.service.js';
import { Activity } from '../leads/activity.model.js';
import { Lead } from '../leads/lead.model.js';
import { notePreview } from '../leads/lead.rules.js';
import { notifyAdmins, notifyUsers } from '../notifications/notifications.service.js';
import { lockTeam } from '../tenants/teamLock.js';
import { User } from '../users/user.model.js';
import { type CsvRow, readRows } from './csvFile.js';
import { deleteFile, openFile } from './fileStore.js';
import {
  Import,
  type ImportDocument,
  type ImportMapping,
  ImportRowIssue,
  MAPPING_TARGETS,
} from './import.model.js';
import {
  type Candidate,
  createRowReader,
  existingReason,
  findExistingLeads,
  type Issue,
  MAX_EXTRA_FIELDS,
} from './importRows.js';

export const BATCH_SIZE = 500;
/** A batch that keeps meeting concurrent duplicates runs at most this many times. */
const MAX_BATCH_ATTEMPTS = 3;
/** Rows read between pauses that let other requests in (a resumed run skips many at once). */
const ROWS_PER_TURN = 200;

/** Another worker has the import now, or it is gone: stop without touching it. */
export class ClaimLostError extends Error {
  override name = 'ClaimLostError';
}
/** The server is shutting down: hand the import back. */
export class ImportInterruptedError extends Error {
  override name = 'ImportInterruptedError';
}

/** The import, only while this claim still holds it. */
export const heldBy = (imp: Pick<ImportDocument, '_id' | 'claims'>) => ({
  _id: imp._id,
  status: 'processing' as const,
  claims: imp.claims,
});

/** Every mapping target, also on imports saved before some of them existed. */
export function mappingOf(imp: Pick<ImportDocument, 'mapping'>): ImportMapping {
  return Object.fromEntries(
    MAPPING_TARGETS.map((t) => [t, imp.mapping?.[t] ?? null]),
  ) as ImportMapping;
}

/** The database refused this row's data itself; trying the same row again can't help. */
function isRowProblem(error: unknown): boolean {
  return (
    isDuplicateKeyError(error) ||
    error instanceof mongoose.Error.ValidationError ||
    error instanceof mongoose.Error.CastError
  );
}

export function announceProgress(
  imp: Pick<ImportDocument, '_id' | 'uploadedBy' | 'totalRows'>,
  status: string,
  processed: number,
) {
  emitToUser(imp.uploadedBy.toString(), 'import:progress', {
    importId: imp._id.toString(),
    status,
    processed,
    total: imp.totalRows,
  });
}

/** Runs inside the import's tenant context. `imp` is the document as claimed. */
export async function processImport(
  imp: ImportDocument,
  options: { leaseMs: number; stopping: () => boolean },
): Promise<void> {
  const reader = createRowReader({
    headers: imp.headers,
    mapping: mappingOf(imp),
    keepExtra: imp.keepExtra,
    country: imp.phoneCountry ?? 'IN',
  });
  const uploader = imp.uploadedBy;
  const mode = imp.distribution?.mode ?? 'none';
  const chosenAgent = mode === 'agent' ? (imp.distribution?.agentId ?? null) : null;

  /**
   * One batch, all or nothing (a transaction). With `unsaved`, the rows are only reported:
   * the database refused them.
   */
  async function processOnce(rows: CsvRow[], unsaved: boolean): Promise<void> {
    const issues: Issue[] = [];
    const candidates: Candidate[] = [];
    for (const row of rows) {
      const result = reader.read(row);
      if ('kind' in result) issues.push(result);
      else candidates.push(result);
    }

    const matchOf = await findExistingLeads(candidates);
    const toCreate: Candidate[] = [];
    const toUpdate: { c: Candidate; leadId: Types.ObjectId; extra: Map<string, string> }[] = [];
    for (const c of candidates) {
      const match = matchOf(c);
      if (unsaved) {
        const reason = "This row couldn't be saved. Check its values and import it again";
        issues.push({ row: c.row, kind: 'error', reason, values: c.values });
      } else if (match === null) toCreate.push(c);
      else if (imp.duplicatePolicy === 'update') {
        toUpdate.push({ c, leadId: match.lead._id, extra: match.lead.extra });
      } else {
        const reason = existingReason(match.by);
        issues.push({ row: c.row, kind: 'duplicate', reason, values: c.values });
      }
    }

    const now = new Date();
    const activities: Record<string, unknown>[] = [];
    let created: { _id: Types.ObjectId }[] = [];
    let toAgent = chosenAgent;
    if (toCreate.length > 0) {
      if (toAgent !== null) {
        // As when leads are assigned by hand: never to someone deactivated since the import was
        // confirmed, or at this very moment (teamLock.ts). Those leads wait for an admin.
        await lockTeam();
        if (!(await User.exists({ _id: toAgent, role: 'agent', status: 'active' }))) toAgent = null;
      }
      created = await Lead.insertMany(
        toCreate.map((c) => ({
          name: c.name,
          phoneE164: c.phone,
          email: c.email,
          city: c.city,
          source: c.source,
          extra: c.extra,
          importId: imp._id,
          createdBy: uploader,
          assignedTo: toAgent,
          assignedAt: toAgent ? now : null,
          ...(mode === 'agent' && toAgent === null ? { flags: { needsAssignment: true } } : {}),
          // The Notes column shows in the Leads list like any other note.
          lastNote: c.notes ? { text: notePreview(c.notes), by: uploader, at: now } : null,
        })),
      );
      created.forEach((lead, i) => {
        const c = toCreate[i];
        activities.push({
          leadId: lead._id,
          actorId: uploader,
          type: 'imported',
          payload: { importId: imp._id, fileName: imp.fileName, row: c?.row },
        });
        if (c?.notes) {
          activities.push({
            leadId: lead._id,
            actorId: uploader,
            type: 'note',
            payload: { note: c.notes },
          });
        }
        if (toAgent) {
          activities.push({
            leadId: lead._id,
            actorId: uploader,
            type: 'assigned',
            payload: { from: null, to: toAgent, reason: 'import', importId: imp._id },
          });
        }
      });
    }

    for (const { c, leadId, extra } of toUpdate) {
      // An existing lead keeps its name unless the row brings a real one: never replace it with
      // the phone or email stand-in a nameless row gets.
      const set: Record<string, unknown> = {};
      const fields: string[] = [];
      if (c.hasName) {
        set.name = c.name;
        fields.push('name');
      }
      if (c.city) {
        set.city = c.city;
        fields.push('city');
      }
      if (c.source) {
        set.source = c.source;
        fields.push('source');
      }
      if (Object.keys(c.extra).length > 0) {
        // Into the found lead's own map: two rows can update one lead (by phone, by email), and
        // the second must keep what the first added.
        for (const [k, v] of Object.entries(c.extra)) extra.set(k, v);
        set.extra = Object.fromEntries([...extra].slice(0, MAX_EXTRA_FIELDS));
        fields.push('extra');
      }
      if (c.notes) set.lastNote = { text: notePreview(c.notes), by: uploader, at: now };
      // Phone and email are never changed by an import: they identify the lead.
      if (Object.keys(set).length > 0) await Lead.updateOne({ _id: leadId }, { $set: set });
      if (fields.length > 0) {
        activities.push({
          leadId,
          actorId: uploader,
          type: 'edited',
          payload: { fields, importId: imp._id },
        });
      }
      if (c.notes)
        activities.push({ leadId, actorId: uploader, type: 'note', payload: { note: c.notes } });
    }
    if (activities.length > 0) await Activity.insertMany(activities);

    let assigned = toAgent !== null ? created.length : 0;
    if (mode === 'auto' && created.length > 0) {
      const result = await distributeLeads(
        created.map((l) => ({ _id: l._id, assignedTo: null })),
        { actorId: uploader, reason: 'import', importId: imp._id, flagLeftovers: true },
      );
      assigned = result.assigned;
    }

    if (issues.length > 0) {
      await ImportRowIssue.insertMany(
        issues.map((i) => ({
          ...i,
          importId: imp._id,
          values: i.values.map((v) => (v.length > 1000 ? `${v.slice(0, 999)}…` : v)),
        })),
      );
    }
    const duplicates = issues.filter((i) => i.kind === 'duplicate').length;
    const progress = await Import.findOneAndUpdate(
      heldBy(imp),
      {
        $inc: {
          'counts.processed': rows.length,
          'counts.created': created.length,
          'counts.updated': toUpdate.length,
          'counts.duplicates': duplicates,
          'counts.failed': issues.length - duplicates,
          'counts.errors': issues.filter((i) => i.kind === 'error').length,
          'counts.assigned': assigned,
          'counts.unassigned': created.length - assigned,
        },
        $set: { leaseUntil: new Date(Date.now() + options.leaseMs), stalls: 0 },
      },
      { returnDocument: 'after', projection: { counts: 1 } },
    );
    if (progress === null) throw new ClaimLostError();
    // Refuses (and rolls this batch back) when a demo business would pass its cap (C8).
    await addLeadUsage(imp.tenantId, created.length);
    await afterCommit(() => {
      // The progress bar moves live; the uploader's screen polls only as a fallback.
      announceProgress(imp, 'processing', progress.counts?.processed ?? 0);
      if (created.length + toUpdate.length > 0) {
        leadsChanged([...created.map((l) => l._id), ...toUpdate.map((u) => u.leadId)]);
      }
    });
  }

  /**
   * If someone else creates a lead with the same phone or email between the duplicate check and
   * the insert, the unique index refuses it, the batch rolls back and runs again, and this time
   * finds that lead (and follows the policy). If the database refuses the data of some row, the
   * batch is halved until that row is alone: it is reported, the others are imported.
   */
  async function processBatch(rows: CsvRow[]): Promise<void> {
    if (options.stopping()) throw new ImportInterruptedError();
    for (let attempt = 1; ; attempt += 1) {
      try {
        await inTransaction(() => processOnce(rows, false));
        return;
      } catch (error) {
        // Without a transaction (local development) part of it may have landed: don't go on.
        if (!isRowProblem(error) || !(await supportsTransactions())) throw error;
        if (isDuplicateKeyError(error) && attempt < MAX_BATCH_ATTEMPTS) {
          logger.info('Import batch met a concurrent duplicate; running it again', {
            importId: imp._id.toString(),
            attempt,
          });
          continue;
        }
        break;
      }
    }
    if (rows.length === 1) {
      await inTransaction(() => processOnce(rows, true));
      return;
    }
    const half = Math.ceil(rows.length / 2);
    await processBatch(rows.slice(0, half));
    await processBatch(rows.slice(half));
  }

  // Rows of earlier runs: read again only to know which contacts the file already used.
  const done = imp.counts?.processed ?? 0;
  let position = 0;
  let batch: CsvRow[] = [];
  const file = openFile({ _id: imp._id, tenantId: imp.tenantId, fileChunks: imp.fileChunks });
  for await (const row of readRows(file, imp.delimiter)) {
    position += 1;
    if (position % ROWS_PER_TURN === 0) await nextTurn();
    if (position <= done) {
      reader.read(row);
      continue;
    }
    batch.push(row);
    if (batch.length === BATCH_SIZE) {
      await processBatch(batch);
      batch = [];
    }
  }
  if (batch.length > 0) await processBatch(batch);
  await finish(imp);
}

/**
 * The end of the import, its notifications and the removal of the file land together: nobody
 * sees a finished import whose notification isn't written yet (audit L2), and an import that
 * isn't finished always still has its file.
 */
async function finish(imp: ImportDocument): Promise<void> {
  await inTransaction(async () => {
    const current = await Import.findOne(heldBy(imp));
    if (current === null) throw new ClaimLostError();
    const c = current.counts;
    await notifyUsers([imp.uploadedBy], {
      type: 'import_finished',
      title: `Import finished: ${current.fileName}`,
      body: `${String(c?.created ?? 0)} created, ${String(c?.updated ?? 0)} updated, ${String(c?.duplicates ?? 0)} ${c?.duplicates === 1 ? 'duplicate' : 'duplicates'} skipped, ${String(c?.failed ?? 0)} failed.`,
      importId: current._id,
    });
    await notifyUnassigned(current);
    await deleteFile(imp._id);
    await Import.updateOne(heldBy(imp), {
      $set: {
        status: 'completed',
        finishedAt: new Date(),
        fileChunks: 0,
        preview: [], // part of the file, so it goes with it
        leaseUntil: null,
      },
    });
    await afterCommit(() => {
      announceProgress(imp, 'completed', c?.processed ?? 0);
    });
  });
}

async function notifyUnassigned(imp: ImportDocument): Promise<void> {
  const unassigned = imp.counts?.unassigned ?? 0;
  if (imp.distribution?.mode === 'none' || unassigned === 0) return;
  await notifyAdmins({
    type: 'no_eligible_agent',
    title: `${String(unassigned)} imported lead${unassigned === 1 ? '' : 's'} need an agent`,
    body:
      imp.distribution?.mode === 'agent'
        ? 'The chosen agent was no longer active. Assign them on the Leads page.'
        : 'Every agent was away or at their lead cap. Assign them on the Leads page.',
    importId: imp._id,
  });
}

/** Ends an import that can't go on. The leads its batches created stay. */
export async function failImport(imp: ImportDocument, message: string): Promise<void> {
  await inTransaction(async () => {
    const failed = await Import.findOneAndUpdate(
      heldBy(imp),
      {
        $set: {
          status: 'failed',
          finishedAt: new Date(),
          error: message,
          fileChunks: 0,
          preview: [],
          leaseUntil: null,
        },
      },
      { returnDocument: 'after' },
    );
    if (failed === null) throw new ClaimLostError();
    await deleteFile(imp._id);
    await notifyUsers([imp.uploadedBy], {
      type: 'import_finished',
      title: `Import stopped: ${failed.fileName}`,
      body: message,
      importId: imp._id,
    });
    await notifyUnassigned(failed);
    await afterCommit(() => {
      announceProgress(imp, 'failed', failed.counts?.processed ?? 0);
    });
  });
}

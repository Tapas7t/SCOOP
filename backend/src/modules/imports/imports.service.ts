// Lead import (PRD §4.3). Upload → inspect (headers, preview, suggested mapping) → confirm →
// background processing in this process, in batches of 500, with progress on the Import doc.
// The uploaded file is deleted as soon as processing ends (IMP-9). Cell values are stored as
// plain text and never evaluated; the errors report escapes formula-like cells (PRD §8).
import { rm } from 'node:fs/promises';
import type { Writable } from 'node:stream';
import { Types } from 'mongoose';
import { z } from 'zod';
import { runWithTenant, withoutTenantScope } from '../../db/tenantContext.js';
import {
  afterCommit,
  inTransaction,
  isDuplicateKeyError,
  supportsTransactions,
} from '../../db/transaction.js';
import { AppError } from '../../utils/AppError.js';
import { assertTenantResource } from '../../utils/assertTenantResource.js';
import { emitToUser, leadsChanged } from '../../realtime/hub.js';
import { logger } from '../../utils/logger.js';
import { toE164 } from '../../utils/phone.js';
import type { AuthContext } from '../auth/auth.service.js';
import { distributeLeads } from '../distribution/distribution.service.js';
import { Activity } from '../leads/activity.model.js';
import { Lead } from '../leads/lead.model.js';
import { NOTE_MAX_LENGTH, notePreview } from '../leads/lead.rules.js';
import { notifyAdmins, notifyUsers } from '../notifications/notifications.service.js';
import { addLeadUsage, DEMO_MAX_IMPORT_ROWS, isDemoTenant } from '../demo/demoPolicy.js';
import { Tenant } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import { csvLine, inspectCsv, readRows } from './csvFile.js';
import {
  IMPORT_FIELDS,
  Import,
  type ImportDocument,
  type ImportField,
  ImportRowIssue,
} from './import.model.js';
import type { ConfirmImportBody, ListImportsQuery } from './imports.schemas.js';
import { suggestMapping } from './mapping.js';

export const BATCH_SIZE = 500;
/** A batch that keeps meeting concurrent duplicates gives up after this many runs. */
const MAX_BATCH_ATTEMPTS = 3;
const MAX_EXTRA_FIELDS = 30;
const UNCONFIRMED_TTL_MS = 24 * 3_600_000;

export interface ImportsConfig {
  maxBytes: number;
  maxRows: number;
  uploadDir: string;
}

export interface UploadedFile {
  path: string;
  originalName: string;
  size: number;
}

type Actor = Pick<AuthContext, 'userId' | 'role' | 'tenantId'>;

const emailCheck = z.email();

function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'upload.csv';
  // eslint-disable-next-line no-control-regex -- strip control characters from a user file name
  return base.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 200) || 'upload.csv';
}

async function removeFile(path: string | null | undefined): Promise<void> {
  if (!path) return;
  try {
    await rm(path, { force: true });
  } catch (error) {
    logger.warn('Could not delete an import file', {
      errorName: error instanceof Error ? error.name : typeof error,
    });
  }
}

export function importView(imp: ImportDocument, uploaderName?: string | null) {
  return {
    id: imp.id,
    fileName: imp.fileName,
    fileSize: imp.fileSize,
    status: imp.status,
    headers: imp.headers,
    preview: imp.preview,
    totalRows: imp.totalRows,
    mapping: imp.mapping,
    keepExtra: imp.keepExtra,
    duplicatePolicy: imp.duplicatePolicy,
    distribution: {
      mode: imp.distribution?.mode ?? 'none',
      agentId: imp.distribution?.agentId?.toString() ?? null,
    },
    counts: imp.counts,
    error: imp.error ?? null,
    uploadedBy: { id: imp.uploadedBy.toString(), name: uploaderName ?? null },
    createdAt: imp.createdAt,
    confirmedAt: imp.confirmedAt ?? null,
    startedAt: imp.startedAt ?? null,
    finishedAt: imp.finishedAt ?? null,
  };
}

/** Sanitises a header into a key the lead's `extra` map accepts. */
function extraKey(header: string): string {
  return header.replace(/[^A-Za-z0-9 _-]/g, '_').slice(0, 50) || 'Column';
}

interface Candidate {
  row: number;
  values: string[];
  /** For a new lead: the row's name, or its phone / email when the row has none. */
  name: string;
  /** True only when the row itself gave a name (never the phone / email stand-in). */
  hasName: boolean;
  phone: string | null;
  email: string | null;
  city: string | null;
  source: string | null;
  notes: string | null;
  extra: Record<string, string>;
}

interface Issue {
  row: number;
  kind: 'failed' | 'duplicate';
  reason: string;
  values: string[];
}

/** Processes one import: runs inside its tenant's context. */
async function runImport(importId: Types.ObjectId): Promise<void> {
  const imp = await Import.findById(importId).orFail();
  const tenant = await Tenant.findById(imp.tenantId).orFail();
  const country = tenant.country;
  imp.status = 'processing';
  imp.startedAt = new Date();
  await imp.save();

  const headerIndex = new Map(imp.headers.map((h, i) => [h, i]));
  const column = (field: ImportField): number | null => {
    const header = imp.mapping?.[field];
    return header ? (headerIndex.get(header) ?? null) : null;
  };
  const cols = Object.fromEntries(IMPORT_FIELDS.map((f) => [f, column(f)])) as Record<
    ImportField,
    number | null
  >;
  const mapped = new Set(Object.values(cols).filter((c): c is number => c !== null));
  const extraCols = imp.keepExtra
    ? imp.headers
        .map((h, i) => ({ key: extraKey(h), i }))
        .filter(({ i }) => !mapped.has(i))
        .slice(0, MAX_EXTRA_FIELDS)
    : [];

  const seenPhones = new Map<string, number>();
  const seenEmails = new Map<string, number>();
  const uploader = imp.uploadedBy;
  const mode = imp.distribution?.mode ?? 'none';
  const agentId = imp.distribution?.agentId ?? null;
  let unassignedTotal = 0;

  const cell = (values: string[], index: number | null) =>
    index === null ? '' : (values[index] ?? '').trim();

  function toCandidate(row: number, values: string[]): Candidate | Issue {
    const fail = (reason: string): Issue => ({ row, kind: 'failed', reason, values });
    const rawPhone = cell(values, cols.phone);
    const rawEmail = cell(values, cols.email).toLowerCase();
    const phone = rawPhone ? toE164(rawPhone, country) : null;
    if (rawPhone && !phone) return fail('Invalid phone number');
    const email = rawEmail || null;
    if (email && (email.length > 254 || !emailCheck.safeParse(email).success)) {
      return fail('Invalid email address');
    }
    if (!phone && !email) return fail('Phone or email is required');

    // A batch that runs again (see processBatch) meets its own rows here: those don't count.
    const earlier = (seen: Map<string, number>, key: string | null) => {
      const at = key ? seen.get(key) : undefined;
      return at === row ? undefined : at;
    };
    const dupRow = earlier(seenPhones, phone) ?? earlier(seenEmails, email);
    if (dupRow) {
      return {
        row,
        kind: 'duplicate',
        reason: `Same ${earlier(seenPhones, phone) ? 'phone' : 'email'} as row ${String(dupRow)} in this file`,
        values,
      };
    }
    if (phone) seenPhones.set(phone, row);
    if (email) seenEmails.set(email, row);

    const rawName = cell(values, cols.name);
    const extra: Record<string, string> = {};
    for (const { key, i } of extraCols) {
      const value = (values[i] ?? '').trim();
      if (value) extra[key] = value.slice(0, 500);
    }
    return {
      row,
      values,
      name: (rawName !== '' ? rawName : (phone ?? email ?? 'Unnamed lead')).slice(0, 120),
      hasName: rawName !== '',
      phone,
      email,
      city: cell(values, cols.city).slice(0, 100) || null,
      source: cell(values, cols.source).slice(0, 60) || null,
      notes: cell(values, cols.notes).slice(0, NOTE_MAX_LENGTH) || null,
      extra,
    };
  }

  /**
   * One batch, all or nothing (a transaction). If someone else creates a lead with the same
   * phone or email between the duplicate check and the insert, the unique index refuses it, the
   * batch rolls back and runs again, and this time finds that lead (and follows the policy).
   */
  async function processBatch(rows: { row: number; values: string[] }[]): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        unassignedTotal += await inTransaction(() => processBatchOnce(rows));
        return;
      } catch (error) {
        const retry =
          isDuplicateKeyError(error) &&
          attempt < MAX_BATCH_ATTEMPTS &&
          (await supportsTransactions()); // without a transaction part of it may have landed
        if (!retry) throw error;
        logger.info('Import batch met a concurrent duplicate; running it again', {
          importId: imp._id.toString(),
          attempt,
        });
      }
    }
  }

  /** Returns how many leads of the batch were left without an agent. */
  async function processBatchOnce(rows: { row: number; values: string[] }[]): Promise<number> {
    const issues: Issue[] = [];
    const candidates: Candidate[] = [];
    for (const { row, values } of rows) {
      const result = toCandidate(row, values);
      if ('kind' in result) issues.push(result);
      else candidates.push(result);
    }

    // Duplicates against existing leads: by phone first, then email (IMP-5).
    const phones = candidates.flatMap((c) => (c.phone ? [c.phone] : []));
    const emails = candidates.flatMap((c) => (c.email ? [c.email] : []));
    const existing =
      phones.length + emails.length === 0
        ? []
        : await Lead.find({
            isDeleted: false,
            $or: [{ phoneE164: { $in: phones } }, { email: { $in: emails } }],
          }).select('_id phoneE164 email extra');
    const byPhone = new Map(existing.flatMap((l) => (l.phoneE164 ? [[l.phoneE164, l]] : [])));
    const byEmail = new Map(existing.flatMap((l) => (l.email ? [[l.email, l]] : [])));

    const toCreate: Candidate[] = [];
    const toUpdate: { c: Candidate; leadId: Types.ObjectId; extra: Map<string, string> }[] = [];
    for (const c of candidates) {
      const match =
        (c.phone ? byPhone.get(c.phone) : undefined) ??
        (c.email ? byEmail.get(c.email) : undefined);
      if (!match) toCreate.push(c);
      else if (imp.duplicatePolicy === 'update') {
        toUpdate.push({ c, leadId: match._id, extra: match.extra });
      } else {
        issues.push({
          row: c.row,
          kind: 'duplicate',
          reason: 'Already a lead in Scoop',
          values: c.values,
        });
      }
    }

    const now = new Date();
    const activities: Record<string, unknown>[] = [];
    let created: { _id: Types.ObjectId }[] = [];
    if (toCreate.length > 0) {
      const toAgent = mode === 'agent' ? agentId : null;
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
        const merged = new Map(extra);
        for (const [k, v] of Object.entries(c.extra)) merged.set(k, v);
        set.extra = Object.fromEntries([...merged].slice(0, MAX_EXTRA_FIELDS));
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

    let assigned = mode === 'agent' ? created.length : 0;
    let unassigned = mode === 'none' ? created.length : 0;
    if (mode === 'auto' && created.length > 0) {
      const result = await distributeLeads(
        created.map((l) => ({ _id: l._id, assignedTo: null })),
        { actorId: uploader, reason: 'import', importId: imp._id, flagLeftovers: true },
      );
      assigned = result.assigned;
      unassigned = result.leftover.length;
    }

    if (issues.length > 0) {
      await ImportRowIssue.insertMany(
        issues.map((i) => ({
          ...i,
          importId: imp._id,
          values: i.values.map((v) => v.slice(0, 1000)),
        })),
      );
    }
    const failed = issues.filter((i) => i.kind === 'failed').length;
    const progress = await Import.findOneAndUpdate(
      { _id: imp._id },
      {
        $inc: {
          'counts.processed': rows.length,
          'counts.created': created.length,
          'counts.updated': toUpdate.length,
          'counts.duplicates': issues.length - failed,
          'counts.failed': failed,
          'counts.assigned': assigned,
          'counts.unassigned': unassigned,
        },
      },
      { returnDocument: 'after', projection: { counts: 1, totalRows: 1 } },
    );
    // Refuses (and rolls this batch back) when a demo business would pass its cap (C8).
    await addLeadUsage(imp.tenantId, created.length);
    await afterCommit(() => {
      // The progress bar moves live; the uploader's screen polls only as a fallback.
      emitToUser(uploader.toString(), 'import:progress', {
        importId: imp._id.toString(),
        status: 'processing',
        processed: progress?.counts?.processed ?? 0,
        total: progress?.totalRows ?? 0,
      });
      if (created.length + toUpdate.length > 0) {
        leadsChanged([...created.map((l) => l._id), ...toUpdate.map((u) => u.leadId)]);
      }
    });
    return unassigned;
  }

  let batch: { row: number; values: string[] }[] = [];
  for await (const row of readRows(imp.storedPath ?? '')) {
    batch.push(row);
    if (batch.length === BATCH_SIZE) {
      await processBatch(batch);
      batch = [];
    }
  }
  if (batch.length > 0) await processBatch(batch);

  // File first: once the import reads "completed", the upload is gone (IMP-9).
  await removeFile(imp.storedPath);
  // The notifications and "completed" land together (audit L2): nobody sees a finished import
  // whose notification isn't written yet, and a failed notification leaves the import not
  // completed (the queue then marks it failed; the leads created so far stay). Socket events go
  // out only after the commit.
  await inTransaction(async () => {
    const current = await Import.findById(imp._id).orFail();
    const c = current.counts;
    await notifyUsers([uploader], {
      type: 'import_finished',
      title: `Import finished: ${current.fileName}`,
      body: `${String(c?.created ?? 0)} created, ${String(c?.updated ?? 0)} updated, ${String(c?.duplicates ?? 0)} ${c?.duplicates === 1 ? 'duplicate' : 'duplicates'} skipped, ${String(c?.failed ?? 0)} failed.`,
      importId: current._id,
    });
    if (mode === 'auto' && unassignedTotal > 0) {
      await notifyAdmins({
        type: 'no_eligible_agent',
        title: `${String(unassignedTotal)} imported lead${unassignedTotal === 1 ? '' : 's'} need an agent`,
        body: 'Every agent was away or at their lead cap. Assign them on the Leads page.',
        importId: current._id,
      });
    }
    await Import.updateOne(
      { _id: imp._id },
      { $set: { status: 'completed', finishedAt: new Date(), storedPath: null } },
    );
    await afterCommit(() => {
      emitToUser(uploader.toString(), 'import:progress', {
        importId: current._id.toString(),
        status: 'completed',
        processed: c?.processed ?? 0,
        total: current.totalRows,
      });
    });
  });
}

export type ImportsService = ReturnType<typeof createImportsService>;

export function createImportsService(config: ImportsConfig) {
  // In-process queue: imports run one at a time, in the background (IMP-6).
  let queue: Promise<void> = Promise.resolve();

  function enqueue(importId: Types.ObjectId, tenantId: string, userId: string): void {
    queue = queue.then(() =>
      runWithTenant({ tenantId, userId, role: 'admin' }, () => runImport(importId)).catch(
        async (error: unknown) => {
          logger.error('Import failed', {
            importId: importId.toString(),
            errorName: error instanceof Error ? error.name : typeof error,
          });
          await runWithTenant({ tenantId, userId: null, role: 'system' }, async () => {
            const imp = await Import.findByIdAndUpdate(importId, {
              $set: {
                status: 'failed',
                finishedAt: new Date(),
                storedPath: null,
                error:
                  error instanceof AppError
                    ? error.message
                    : 'Something went wrong while importing. Leads created so far were kept.',
              },
            });
            await removeFile(imp?.storedPath);
          }).catch(() => undefined);
        },
      ),
    );
  }

  async function upload(file: UploadedFile, actor: Actor) {
    let inspection;
    try {
      // Public demo businesses take smaller files (C8).
      const maxRows = (await isDemoTenant(actor.tenantId))
        ? Math.min(config.maxRows, DEMO_MAX_IMPORT_ROWS)
        : config.maxRows;
      inspection = await inspectCsv(file.path, maxRows);
    } catch (error) {
      await removeFile(file.path);
      throw error;
    }
    const imp = await Import.create({
      uploadedBy: actor.userId,
      fileName: cleanFileName(file.originalName),
      fileSize: file.size,
      storedPath: file.path,
      headers: inspection.headers,
      preview: inspection.preview,
      totalRows: inspection.totalRows,
    });
    const suggested = suggestMapping(inspection.headers);
    return { ...importView(imp), suggestedMapping: suggested };
  }

  async function confirm(id: string, input: ConfirmImportBody, actor: Actor) {
    const imp = await assertTenantResource(Import, id);
    if (imp.status !== 'uploaded' || !imp.storedPath) {
      throw new AppError(409, 'CONFLICT', 'This import was already started or has expired');
    }
    const headers = new Set(imp.headers);
    const fields: Record<string, string[]> = {};
    for (const field of IMPORT_FIELDS) {
      const header = input.mapping[field];
      if (header && !headers.has(header))
        fields[`mapping.${field}`] = ['Not a column of this file'];
    }
    const used = IMPORT_FIELDS.map((f) => input.mapping[f]).filter(Boolean);
    if (new Set(used).size !== used.length) {
      fields.mapping = ['Map each column to one field only'];
    }
    let agent = null;
    if (input.distribution !== 'auto' && input.distribution !== 'none') {
      agent = await User.findOne({ _id: input.distribution, role: 'agent', status: 'active' });
      if (!agent) fields.distribution = ['Choose an active agent'];
    }
    if (Object.keys(fields).length > 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed', fields);
    }

    const started = await Import.findOneAndUpdate(
      { _id: imp._id, status: 'uploaded' },
      {
        $set: {
          status: 'queued',
          mapping: Object.fromEntries(IMPORT_FIELDS.map((f) => [f, input.mapping[f] ?? null])),
          keepExtra: input.keepExtra,
          duplicatePolicy: input.duplicatePolicy,
          distribution: {
            mode: agent ? 'agent' : input.distribution,
            agentId: agent?._id ?? null,
          },
          confirmedBy: actor.userId,
          confirmedAt: new Date(),
        },
      },
      { returnDocument: 'after' },
    );
    if (!started) throw new AppError(409, 'CONFLICT', 'This import was already started');
    enqueue(started._id, actor.tenantId, actor.userId);
    return importView(started);
  }

  async function withNames(imports: ImportDocument[]) {
    const users = await User.find({ _id: { $in: imports.map((i) => i.uploadedBy) } }).select(
      'name',
    );
    const names = new Map(users.map((u) => [u.id, u.name]));
    return imports.map((i) => importView(i, names.get(i.uploadedBy.toString())));
  }

  async function list(query: ListImportsQuery) {
    const [total, items] = await Promise.all([
      Import.countDocuments({}),
      Import.find({})
        .select('-preview -headers')
        .sort({ createdAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit),
    ]);
    return {
      data: await withNames(items),
      pagination: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async function get(id: string) {
    const imp = await assertTenantResource(Import, id);
    const [view] = await withNames([imp]);
    return { ...view, suggestedMapping: suggestMapping(imp.headers) };
  }

  /** Streams the failed / duplicate rows as CSV (IMP-7). */
  function findOne(id: string): Promise<ImportDocument> {
    return assertTenantResource(Import, id);
  }

  async function writeErrorsCsv(imp: ImportDocument, out: Writable): Promise<void> {
    out.write('\uFEFF'); // BOM: Excel opens UTF-8 correctly
    out.write(csvLine(['Row', 'Result', 'Reason', ...imp.headers]));
    const cursor = ImportRowIssue.find({ importId: imp._id }).sort({ row: 1 }).cursor();
    for await (const issue of cursor) {
      const line = csvLine([
        String(issue.row),
        issue.kind === 'failed' ? 'Failed' : 'Skipped duplicate',
        issue.reason,
        ...issue.values,
      ]);
      if (!out.write(line)) await new Promise((resolve) => out.once('drain', resolve));
    }
  }

  return { upload, confirm, list, get, findOne, writeErrorsCsv, idle: () => queue };
}

/**
 * Hourly cleanup: deletes the files of imports never confirmed within 24 h (status → expired).
 * Platform-level scan; returns how many it expired.
 */
export async function expireUnconfirmedImports(now = new Date()): Promise<number> {
  const stale = await withoutTenantScope('import cleanup scan', () =>
    Import.find({
      status: 'uploaded',
      createdAt: { $lt: new Date(now.getTime() - UNCONFIRMED_TTL_MS) },
    })
      .select('_id storedPath')
      .lean(),
  );
  for (const imp of stale) {
    await removeFile(imp.storedPath);
    await withoutTenantScope('import cleanup', () =>
      Import.updateOne(
        { _id: imp._id, status: 'uploaded' },
        { $set: { status: 'expired', storedPath: null } },
      ),
    );
  }
  return stale.length;
}

/** At startup: imports cut off by a restart are marked failed and their files removed. */
export async function failInterruptedImports(): Promise<number> {
  const stuck = await withoutTenantScope('import recovery scan', () =>
    Import.find({ status: { $in: ['queued', 'processing'] } })
      .select('_id storedPath')
      .lean(),
  );
  for (const imp of stuck) {
    await removeFile(imp.storedPath);
    await withoutTenantScope('import recovery', () =>
      Import.updateOne(
        { _id: imp._id },
        {
          $set: {
            status: 'failed',
            storedPath: null,
            finishedAt: new Date(),
            error:
              'The server restarted during this import. Leads created so far were kept; upload the file again to finish (duplicates are detected).',
          },
        },
      ),
    );
  }
  return stuck.length;
}

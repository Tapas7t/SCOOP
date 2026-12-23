// Lead import (PRD §4.3). Upload → inspect (headers, preview, suggested mapping) → check the
// rows → confirm → background processing by a worker (importWorker.ts), with progress on the
// Import doc. The uploaded file is deleted as soon as processing ends (IMP-9). Cell values are
// stored as plain text and never evaluated; the errors report escapes formula-like cells (PRD §8).
import type { Writable } from 'node:stream';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { Types } from 'mongoose';
import { withoutTenantScope } from '../../db/tenantContext.js';
import { AppError } from '../../utils/AppError.js';
import { assertTenantResource } from '../../utils/assertTenantResource.js';
import type { AuthContext } from '../auth/auth.service.js';
import { DEMO_MAX_IMPORT_ROWS, isDemoTenant } from '../demo/demoPolicy.js';
import { Tenant } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import { csvLine, type CsvRow, inspectCsv, readRows } from './csvFile.js';
import {
  deleteFile,
  deleteStrayUploads,
  deleteUnusedFiles,
  openFile,
  removeFromDisk,
  saveFile,
} from './fileStore.js';
import {
  Import,
  type ImportDocument,
  ImportFileChunk,
  type ImportMapping,
  ImportRowIssue,
  MAPPING_TARGETS,
} from './import.model.js';
import { BATCH_SIZE, mappingOf } from './importProcessor.js';
import {
  type Candidate,
  createRowReader,
  existingReason,
  extraColumns,
  findExistingLeads,
} from './importRows.js';
import type { CheckImportBody, ConfirmImportBody, ListImportsQuery } from './imports.schemas.js';
import { importWorker } from './importWorker.js';
import { suggestMapping } from './mapping.js';

const UNCONFIRMED_TTL_MS = 24 * 3_600_000;
/** Files of one business that may wait to be confirmed; a newer upload retires the oldest. */
const MAX_WAITING_UPLOADS = 3;
/** Rows shown in full by a check (IMP-3), and problem rows listed besides them. */
const PREVIEW_ROWS = 20;
const LISTED_PROBLEMS = 50;
/** Rows listed with their reason on a finished import; the errors report has them all. */
const LISTED_REASONS = 10;
/** An import of the previous version (file on local disk) without progress for this long. */
const OLD_IMPORT_STUCK_MS = 10 * 60_000;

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

function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'upload.csv';
  // eslint-disable-next-line no-control-regex -- strip control characters from a user file name
  return base.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 200) || 'upload.csv';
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
    mapping: mappingOf(imp),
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

const notStartable = () =>
  new AppError(409, 'CONFLICT', 'This import was already started or has expired');

/** The mapping as asked for, checked against the file's own columns. */
function checkMapping(imp: ImportDocument, input: CheckImportBody['mapping']) {
  const headers = new Set(imp.headers);
  const fields: Record<string, string[]> = {};
  const mapping = Object.fromEntries(
    MAPPING_TARGETS.map((target) => [target, input[target] ?? null]),
  ) as ImportMapping;
  for (const target of MAPPING_TARGETS) {
    const header = mapping[target];
    if (header !== null && !headers.has(header)) {
      fields[`mapping.${target}`] = ['Not a column of this file'];
    }
  }
  const used = Object.values(mapping).filter((header) => header !== null);
  if (new Set(used).size !== used.length) {
    fields.mapping = ['Map each column to one field only'];
  }
  return { mapping, fields };
}

export type ImportsService = ReturnType<typeof createImportsService>;

export function createImportsService(config: ImportsConfig) {
  async function upload(file: UploadedFile, actor: Actor) {
    // The request's copy on this server's disk is only for reading it here; the import's own
    // copy goes to MongoDB, where any instance finds it (fileStore.ts).
    try {
      // Public demo businesses take smaller files (C8).
      const maxRows = (await isDemoTenant(actor.tenantId))
        ? Math.min(config.maxRows, DEMO_MAX_IMPORT_ROWS)
        : config.maxRows;
      const inspection = await inspectCsv(file.path, maxRows);
      const id = new Types.ObjectId();
      let imp: ImportDocument;
      try {
        const fileChunks = await saveFile(id, file.path);
        imp = await Import.create({
          _id: id,
          uploadedBy: actor.userId,
          fileName: cleanFileName(file.originalName),
          fileSize: file.size,
          fileChunks,
          delimiter: inspection.delimiter,
          headers: inspection.headers,
          preview: inspection.preview,
          totalRows: inspection.totalRows,
        });
      } catch (error) {
        await deleteFile(id).catch(() => undefined); // else the hourly cleanup does it
        throw error;
      }
      const waiting = await Import.find({ status: 'uploaded' })
        .select('_id')
        .sort({ createdAt: -1, _id: -1 })
        .skip(MAX_WAITING_UPLOADS);
      for (const old of waiting) await expireUpload(old._id);
      return { ...importView(imp), ...suggestions(imp) };
    } finally {
      await removeFromDisk(file.path);
    }
  }

  function suggestions(imp: ImportDocument) {
    const { mapping, uncertain } = suggestMapping(imp.headers);
    return { suggestedMapping: mapping, uncertainMapping: uncertain };
  }

  /**
   * Reads the whole file with this mapping and says what an import would do with each row,
   * without saving anything. The import checks every row again: leads can change meanwhile.
   */
  async function check(id: string, input: CheckImportBody, actor: Actor) {
    const imp = await assertTenantResource(Import, id);
    if (imp.status !== 'uploaded' || imp.fileChunks === 0) throw notStartable();
    const { mapping, fields } = checkMapping(imp, input.mapping);
    if (Object.keys(fields).length > 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed', fields);
    }
    const tenant = await Tenant.findById(actor.tenantId).select('country').orFail();
    const rules = {
      headers: imp.headers,
      mapping,
      keepExtra: input.keepExtra,
      country: tenant.country,
    };
    const reader = createRowReader(rules);

    const counts = { valid: 0, invalid: 0, duplicatesInFile: 0, duplicatesExisting: 0 };
    interface CheckedRow {
      row: number;
      status: 'valid' | 'invalid' | 'duplicate';
      /** Where a duplicate's twin is. */
      duplicateOf: 'file' | 'existing' | null;
      reason: string | null;
      values: ReturnType<typeof reader.fieldsOf>;
    }
    const preview: CheckedRow[] = [];
    const problems: CheckedRow[] = [];

    async function checkRows(rows: CsvRow[]) {
      const read = rows.map((row) => reader.read(row));
      const matchOf = await findExistingLeads(read.filter((r): r is Candidate => !('kind' in r)));
      read.forEach((result, i) => {
        const checked: Omit<CheckedRow, 'values'> = {
          row: result.row,
          status: 'valid',
          duplicateOf: null,
          reason: null,
        };
        if ('kind' in result) {
          checked.reason = result.reason;
          if (result.kind === 'duplicate') {
            checked.status = 'duplicate';
            checked.duplicateOf = 'file';
            counts.duplicatesInFile += 1;
          } else {
            checked.status = 'invalid';
            counts.invalid += 1;
          }
        } else {
          const match = matchOf(result);
          if (match === null) counts.valid += 1;
          else {
            checked.status = 'duplicate';
            checked.duplicateOf = 'existing';
            checked.reason = existingReason(match.by);
            counts.duplicatesExisting += 1;
          }
        }
        const inPreview = preview.length < PREVIEW_ROWS;
        const inProblems = checked.status !== 'valid' && problems.length < LISTED_PROBLEMS;
        if (!inPreview && !inProblems) return;
        const full = { ...checked, values: reader.fieldsOf(rows[i]?.values ?? []) };
        if (inPreview) preview.push(full);
        if (inProblems) problems.push(full);
      });
    }

    let batch: CsvRow[] = [];
    const file = openFile({ _id: imp._id, tenantId: imp.tenantId, fileChunks: imp.fileChunks });
    for await (const row of readRows(file, imp.delimiter)) {
      batch.push(row);
      if (batch.length === BATCH_SIZE) {
        await checkRows(batch);
        batch = [];
        await nextTurn(); // let other requests in
      }
    }
    if (batch.length > 0) await checkRows(batch);

    const extra = extraColumns(rules);
    return {
      totalRows: imp.totalRows,
      counts,
      preview,
      problems,
      extraColumns: { kept: extra.kept.map((c) => c.header), dropped: extra.dropped },
    };
  }

  async function confirm(id: string, input: ConfirmImportBody, actor: Actor) {
    const imp = await assertTenantResource(Import, id);
    if (imp.status !== 'uploaded' || imp.fileChunks === 0) throw notStartable();
    const { mapping, fields } = checkMapping(imp, input.mapping);
    let agent = null;
    if (input.distribution !== 'auto' && input.distribution !== 'none') {
      agent = await User.findOne({ _id: input.distribution, role: 'agent', status: 'active' });
      if (!agent) fields.distribution = ['Choose an active agent'];
    }
    if (Object.keys(fields).length > 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed', fields);
    }
    const tenant = await Tenant.findById(actor.tenantId).select('country').orFail();

    const started = await Import.findOneAndUpdate(
      { _id: imp._id, status: 'uploaded' },
      {
        $set: {
          status: 'queued',
          mapping,
          keepExtra: input.keepExtra,
          duplicatePolicy: input.duplicatePolicy,
          distribution: {
            mode: agent ? 'agent' : input.distribution,
            agentId: agent?._id ?? null,
          },
          phoneCountry: tenant.country,
          confirmedBy: actor.userId,
          confirmedAt: new Date(),
        },
      },
      { returnDocument: 'after' },
    );
    if (!started) throw notStartable();
    importWorker.kick();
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
    // The first reasons rows were left out, invalid ones before duplicates (kinds sort that way).
    const ended = imp.status === 'completed' || imp.status === 'failed';
    const problems = ended
      ? await ImportRowIssue.find({ importId: imp._id })
          .sort({ kind: -1, row: 1 })
          .limit(LISTED_REASONS)
          .select('row kind reason')
      : [];
    return {
      ...view,
      ...suggestions(imp),
      problems: problems.map(({ row, kind, reason }) => ({ row, kind, reason })),
    };
  }

  function findOne(id: string): Promise<ImportDocument> {
    return assertTenantResource(Import, id);
  }

  /** Streams the rows that were not imported, with the reason for each, as CSV (IMP-7). */
  async function writeErrorsCsv(imp: ImportDocument, out: Writable): Promise<void> {
    out.write('\uFEFF'); // BOM: Excel opens UTF-8 correctly
    out.write(csvLine(['Row', 'Result', 'Reason', ...imp.headers]));
    const cursor = ImportRowIssue.find({ importId: imp._id }).sort({ row: 1 }).cursor();
    for await (const issue of cursor) {
      const line = csvLine([
        String(issue.row),
        RESULT_LABEL[issue.kind],
        issue.reason,
        ...imp.headers.map((_, i) => issue.values[i] ?? ''),
        ...issue.values.slice(imp.headers.length),
      ]);
      if (out.destroyed) return; // the download was cancelled
      if (!out.write(line)) {
        await new Promise<void>((resolve) => {
          const go = () => {
            out.off('drain', go).off('close', go);
            resolve();
          };
          out.once('drain', go).once('close', go);
        });
      }
    }
  }

  return { upload, check, confirm, list, get, findOne, writeErrorsCsv };
}

const RESULT_LABEL = {
  failed: 'Invalid',
  duplicate: 'Skipped duplicate',
  error: 'Failed',
} as const;

/** Retires an upload nobody confirmed. Does nothing if it was confirmed at this very moment. */
async function expireUpload(id: Types.ObjectId): Promise<boolean> {
  // Status first: from here on it can't be confirmed, so nothing needs the file any more.
  const imp = await Import.findOneAndUpdate(
    { _id: id, status: 'uploaded' },
    { $set: { status: 'expired', fileChunks: 0, preview: [], storedPath: null } },
    { returnDocument: 'before', projection: { storedPath: 1 } },
  );
  if (imp === null) return false;
  await ImportFileChunk.deleteMany({ importId: id });
  await removeFromDisk(imp.storedPath);
  return true;
}

/** Uploads never confirmed within 24 h (status → expired). Returns how many it expired. */
export async function expireUnconfirmedImports(now = new Date()): Promise<number> {
  return withoutTenantScope('import cleanup', async () => {
    const stale = await Import.find({
      status: 'uploaded',
      createdAt: { $lt: new Date(now.getTime() - UNCONFIRMED_TTL_MS) },
    }).select('_id');
    let expired = 0;
    for (const imp of stale) if (await expireUpload(imp._id)) expired += 1;
    return expired;
  });
}

/**
 * Imports started by the version that kept files on the server's disk (fileChunks 0) can't be
 * continued. Marks them failed once they make no progress for 10 minutes, so one that such a
 * server is still running during a deploy is left alone.
 */
export async function failOldInterruptedImports(now = new Date()): Promise<number> {
  return withoutTenantScope('import cleanup', async () => {
    const stuck = {
      status: { $in: ['queued', 'processing'] as const },
      fileChunks: { $in: [0, null] },
      updatedAt: { $lt: new Date(now.getTime() - OLD_IMPORT_STUCK_MS) },
    };
    let failed = 0;
    for (const { _id } of await Import.find(stuck).select('_id')) {
      const imp = await Import.findOneAndUpdate(
        { ...stuck, _id },
        {
          $set: {
            status: 'failed',
            storedPath: null,
            finishedAt: now,
            error:
              'The server restarted during this import. Leads created so far were kept; upload the file again to finish (duplicates are detected).',
          },
        },
        { returnDocument: 'before', projection: { storedPath: 1 } },
      );
      if (imp === null) continue;
      await removeFromDisk(imp.storedPath);
      failed += 1;
    }
    return failed;
  });
}

/** The hourly import cleanup. Never touches a file that a waiting or running import needs. */
export async function cleanUpImports(uploadDir: string, now = new Date()): Promise<number> {
  const expired = await expireUnconfirmedImports(now);
  const failed = await failOldInterruptedImports(now);
  const files = await deleteUnusedFiles(now);
  return expired + failed + files + (await deleteStrayUploads(uploadDir, now));
}

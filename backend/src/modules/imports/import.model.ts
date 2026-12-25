// Lead imports (PRD §4.3, §5 `imports`). The uploaded file waits in MongoDB (ImportFileChunk)
// until it is processed (IMP-9), so any instance can pick it up, also after a restart. The doc
// keeps headers, a 20-row preview, the options and the counts, and is the queue entry itself
// (importWorker.ts): status, the lease of the worker that has it, and how far it got
// (counts.processed, committed with each batch).
import { type HydratedDocument, type InferSchemaType, model, Schema } from 'mongoose';
import { tenantScope, type WithTenant } from '../../db/plugins/tenantScope.js';

export const IMPORT_STATUSES = [
  'uploaded', // waiting for the admin to confirm the mapping
  'queued',
  'processing',
  'completed',
  'failed',
  'expired', // never confirmed; file removed
] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

export const IMPORT_FIELDS = ['name', 'phone', 'email', 'city', 'source', 'notes'] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

/** Two columns that together make the lead's single `name`, instead of mapping `name`. */
export const NAME_PARTS = ['firstName', 'lastName'] as const;
/** Everything a column can be mapped to. */
export const MAPPING_TARGETS = [...IMPORT_FIELDS, ...NAME_PARTS] as const;
export type MappingTarget = (typeof MAPPING_TARGETS)[number];
export type ImportMapping = Record<MappingTarget, string | null>;

const count = { type: Number, min: 0, default: 0 };

const importSchema = new Schema(
  {
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    fileName: { type: String, required: true, maxlength: 200 },
    fileSize: { type: Number, required: true, min: 0 },
    // How many ImportFileChunk pieces hold the file; 0 once deleted.
    fileChunks: count,
    delimiter: { type: String, enum: [',', ';', '\t'], default: ',' },
    // Before files moved to MongoDB: the file's path on the server's disk. Only read to clean up
    // imports of that version. Never sent to clients.
    storedPath: { type: String, default: null },
    status: { type: String, enum: IMPORT_STATUSES, default: 'uploaded', required: true },
    headers: { type: [String], default: [] },
    preview: { type: [[String]], default: [] },
    totalRows: count,
    // field → header name (null = not mapped)
    mapping: {
      name: { type: String, default: null },
      phone: { type: String, default: null },
      email: { type: String, default: null },
      city: { type: String, default: null },
      source: { type: String, default: null },
      notes: { type: String, default: null },
      firstName: { type: String, default: null },
      lastName: { type: String, default: null },
    },
    keepExtra: { type: Boolean, default: true },
    duplicatePolicy: { type: String, enum: ['skip', 'update'], default: 'skip' },
    distribution: {
      mode: { type: String, enum: ['auto', 'agent', 'none'], default: 'none' },
      agentId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    },
    counts: {
      processed: count,
      created: count,
      updated: count,
      duplicates: count,
      // Every row that could not be imported: invalid ones, and those counted in `errors`.
      failed: count,
      // The part of `failed` that was valid but could not be saved.
      errors: count,
      assigned: count,
      unassigned: count,
    },
    error: { type: String, default: null, maxlength: 500 },
    confirmedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    confirmedAt: { type: Date, default: null },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    // The business's country at confirm: a run that resumes reads phone numbers the same way.
    phoneCountry: { type: String, default: null },
    // ── Queue (importWorker.ts) ──
    // Which claim holds the import: +1 each time a worker takes it. Every batch checks it, so a
    // worker that lost its lease can't write any more.
    claims: count,
    leaseUntil: { type: Date, default: null },
    // Claims in a row that ended without one saved batch; reset by each saved batch.
    stalls: count,
    // Queued again after a problem: not before this time.
    nextAttemptAt: { type: Date, default: null },
  },
  { timestamps: true, minimize: false },
);

importSchema.plugin(tenantScope);
importSchema.index({ tenantId: 1, createdAt: -1 });
importSchema.index({ status: 1, createdAt: 1 });

export type ImportAttrs = WithTenant<InferSchemaType<typeof importSchema>>;
export type ImportDocument = HydratedDocument<ImportAttrs>;
export const Import = model<ImportAttrs>('Import', importSchema);

// Rows that failed or were skipped as duplicates, for the downloadable report (IMP-7).
// Kept 30 days (PRD §8 retention).
const rowIssueSchema = new Schema(
  {
    importId: { type: Schema.Types.ObjectId, ref: 'Import', required: true },
    row: { type: Number, required: true }, // spreadsheet row number (header = row 1)
    // failed = invalid; error = valid, but it could not be saved.
    kind: { type: String, enum: ['failed', 'duplicate', 'error'], required: true },
    reason: { type: String, required: true, maxlength: 300 },
    values: { type: [String], default: [] },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
rowIssueSchema.plugin(tenantScope);
rowIssueSchema.index({ tenantId: 1, importId: 1, row: 1 });
rowIssueSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });

export type ImportRowIssueAttrs = WithTenant<InferSchemaType<typeof rowIssueSchema>>;
export const ImportRowIssue = model<ImportRowIssueAttrs>('ImportRowIssue', rowIssueSchema);

// The uploaded file, in gzipped pieces, until the import ends. In MongoDB because the free
// host's disk is lost at every restart and is not shared between instances. No TTL on purpose:
// a timer must never remove a file that an import still needs (see fileStore.ts for cleanup).
const fileChunkSchema = new Schema(
  {
    importId: { type: Schema.Types.ObjectId, ref: 'Import', required: true },
    seq: { type: Number, required: true, min: 0 },
    data: { type: Buffer, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
fileChunkSchema.plugin(tenantScope);
// Import first: the cleanup looks for files across businesses.
fileChunkSchema.index({ importId: 1, seq: 1 }, { unique: true });

export type ImportFileChunkAttrs = WithTenant<InferSchemaType<typeof fileChunkSchema>>;
export const ImportFileChunk = model<ImportFileChunkAttrs>('ImportFileChunk', fileChunkSchema);

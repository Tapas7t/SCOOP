// Lead imports (PRD §4.3, §5 `imports`). The uploaded file lives on local disk only until it is
// processed (IMP-9); the doc keeps headers, a 20-row preview, the options and the counts.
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

const count = { type: Number, min: 0, default: 0 };

const importSchema = new Schema(
  {
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    fileName: { type: String, required: true, maxlength: 200 },
    fileSize: { type: Number, required: true, min: 0 },
    // Server-side path of the uploaded file; null once deleted. Never sent to clients.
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
      failed: count,
      assigned: count,
      unassigned: count,
    },
    error: { type: String, default: null, maxlength: 500 },
    confirmedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    confirmedAt: { type: Date, default: null },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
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
    kind: { type: String, enum: ['failed', 'duplicate'], required: true },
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

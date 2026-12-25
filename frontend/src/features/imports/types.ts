export const IMPORT_FIELDS = ['name', 'phone', 'email', 'city', 'source', 'notes'] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
/** What a column can be mapped to: a lead field, or one half of the lead's name. */
export const MAPPING_TARGETS = [
  'name',
  'firstName',
  'lastName',
  'phone',
  'email',
  'city',
  'source',
  'notes',
] as const satisfies readonly (ImportField | 'firstName' | 'lastName')[];
export type MappingTarget = (typeof MAPPING_TARGETS)[number];
export type ImportMapping = Record<MappingTarget, string | null>;

export type ImportStatus =
  'uploaded' | 'queued' | 'processing' | 'completed' | 'failed' | 'expired';

export interface ImportJob {
  id: string;
  fileName: string;
  fileSize: number;
  status: ImportStatus;
  headers: string[];
  preview: string[][];
  totalRows: number;
  mapping: ImportMapping;
  keepExtra: boolean;
  duplicatePolicy: 'skip' | 'update';
  distribution: { mode: 'auto' | 'agent' | 'none'; agentId: string | null };
  counts: {
    processed: number;
    created: number;
    updated: number;
    duplicates: number;
    /** Every row that could not be imported: invalid ones and those in `errors`. */
    failed: number;
    /** The part of `failed` that was valid but could not be saved. */
    errors?: number;
    assigned: number;
    unassigned: number;
  };
  error: string | null;
  uploadedBy: { id: string; name: string | null };
  createdAt: string;
  confirmedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  /** Columns the server is sure about. */
  suggestedMapping?: ImportMapping;
  /** Possible columns, to be confirmed by the admin. */
  uncertainMapping?: ImportMapping;
  /** After the import: the first rows that were not imported, invalid ones first. */
  problems?: { row: number; kind: 'failed' | 'duplicate' | 'error'; reason: string }[];
}

/** What an import would do with one row. */
export interface CheckedRow {
  row: number;
  status: 'valid' | 'invalid' | 'duplicate';
  duplicateOf: 'file' | 'existing' | null;
  reason: string | null;
  values: Record<ImportField, string>;
}

/** POST /imports/:id/check: the whole file checked, nothing saved. */
export interface ImportCheck {
  totalRows: number;
  counts: { valid: number; invalid: number; duplicatesInFile: number; duplicatesExisting: number };
  /** The first 20 rows. */
  preview: CheckedRow[];
  /** The first 50 rows that are not valid, from anywhere in the file. */
  problems: CheckedRow[];
  extraColumns: { kept: string[]; dropped: string[] };
}

export const FIELD_LABEL: Record<ImportField, string> = {
  name: 'Name',
  phone: 'Phone',
  email: 'Email',
  city: 'City',
  source: 'Source',
  notes: 'Notes',
};

export const TARGET_LABEL: Record<MappingTarget, string> = {
  ...FIELD_LABEL,
  name: 'Full name',
  firstName: 'First name',
  lastName: 'Last name',
};

export const EXCEL_HINT = 'Excel files: open in Excel and use File → Save As → CSV (UTF-8)';
/** Matches the server default IMPORT_MAX_MB; the server checks the real limit. */
export const MAX_UPLOAD_MB = 10;

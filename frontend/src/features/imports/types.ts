export const IMPORT_FIELDS = ['name', 'phone', 'email', 'city', 'source', 'notes'] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export type ImportMapping = Record<ImportField, string | null>;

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
    failed: number;
    assigned: number;
    unassigned: number;
  };
  error: string | null;
  uploadedBy: { id: string; name: string | null };
  createdAt: string;
  confirmedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  suggestedMapping?: ImportMapping;
}

export const FIELD_LABEL: Record<ImportField, string> = {
  name: 'Name',
  phone: 'Phone',
  email: 'Email',
  city: 'City',
  source: 'Source',
  notes: 'Notes',
};

export const EXCEL_HINT = 'Excel files: open in Excel and use File → Save As → CSV (UTF-8)';
/** Matches the server default IMPORT_MAX_MB; the server checks the real limit. */
export const MAX_UPLOAD_MB = 10;

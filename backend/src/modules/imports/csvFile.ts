// CSV reading for imports: type sniffing, header + preview inspection, and record streaming.
// Excel workbooks are refused (no audited parser yet; see docs/BACKLOG.md).
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { parse } from 'csv-parse';
import { AppError } from '../../utils/AppError.js';

export const EXCEL_HINT = 'Excel files: open in Excel and use File → Save As → CSV (UTF-8)';
const EXCEL_EXTENSIONS = /\.(xlsx|xlsm|xlsb|xls|ods|numbers)$/i;
const MAX_COLUMNS = 100;
const PREVIEW_ROWS = 20;

export function invalidFile(message: string): AppError {
  return new AppError(400, 'IMPORT_INVALID_FILE', message);
}

/** Extension check, run by multer before anything is written. */
export function checkFileName(name: string): void {
  if (EXCEL_EXTENSIONS.test(name)) {
    throw invalidFile(`Excel files can't be imported yet. ${EXCEL_HINT}, then upload the CSV.`);
  }
  if (!/\.csv$/i.test(name)) {
    throw invalidFile(`Upload a .csv file. ${EXCEL_HINT}.`);
  }
}

type Delimiter = ',' | ';' | '\t';

/** Looks at the first bytes: refuses workbooks / binaries renamed .csv, picks the delimiter. */
async function sniff(path: string): Promise<Delimiter> {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const head = buffer.subarray(0, bytesRead);
    const zip = head.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    const ole = head.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]));
    if (zip || ole) {
      throw invalidFile(`This is an Excel file renamed to .csv. ${EXCEL_HINT}.`);
    }
    if (head.includes(0)) throw invalidFile('This file is not a text CSV file.');
    const firstLine = head.toString('utf8').split(/\r?\n/, 1)[0] ?? '';
    const counts: [Delimiter, number][] = [
      [',', firstLine.split(',').length],
      [';', firstLine.split(';').length],
      ['\t', firstLine.split('\t').length],
    ];
    counts.sort((a, b) => b[1] - a[1]);
    return counts[0]?.[1] && counts[0][1] > 1 ? counts[0][0] : ',';
  } finally {
    await handle.close();
  }
}

function parser(delimiter: Delimiter, withInfo = false) {
  return parse({
    info: withInfo,
    bom: true,
    delimiter,
    relax_column_count: true,
    relax_quotes: true,
    skip_empty_lines: true,
    skip_records_with_empty_values: true,
    trim: true,
    max_record_size: 64 * 1024,
  });
}

/** Unique, non-empty header names: blanks become "Column 3", repeats "Phone (2)". */
export function cleanHeaders(raw: string[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((value, i) => {
    const base = value.replace(/\s+/g, ' ').trim().slice(0, 100) || `Column ${String(i + 1)}`;
    const n = (seen.get(base.toLowerCase()) ?? 0) + 1;
    seen.set(base.toLowerCase(), n);
    return n === 1 ? base : `${base} (${String(n)})`;
  });
}

function readError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const line = (error as { lines?: number }).lines;
  return invalidFile(
    `We couldn't read this CSV${line ? ` (around line ${String(line)})` : ''}. Check it opens in a spreadsheet and save it again as CSV (UTF-8).`,
  );
}

export interface CsvInspection {
  headers: string[];
  preview: string[][];
  totalRows: number;
  delimiter: Delimiter;
}

/** Reads the whole file once: headers, first 20 rows, row count (capped at maxRows). */
export async function inspectCsv(path: string, maxRows: number): Promise<CsvInspection> {
  const delimiter = await sniff(path);
  let headers: string[] | null = null;
  const preview: string[][] = [];
  let totalRows = 0;
  try {
    const records = createReadStream(path).pipe(parser(delimiter));
    for await (const record of records as AsyncIterable<string[]>) {
      if (headers === null) {
        if (record.length > MAX_COLUMNS) {
          throw invalidFile(`This file has more than ${String(MAX_COLUMNS)} columns.`);
        }
        headers = cleanHeaders(record);
        continue;
      }
      totalRows += 1;
      if (totalRows > maxRows) {
        records.destroy();
        throw invalidFile(
          `This file has more than ${maxRows.toLocaleString('en-IN')} rows. Split it into smaller files.`,
        );
      }
      if (preview.length < PREVIEW_ROWS) preview.push(record.slice(0, headers.length));
    }
  } catch (error) {
    throw readError(error);
  }
  if (headers === null || totalRows === 0) {
    throw invalidFile('This file has no rows under the header row.');
  }
  return { headers, preview, totalRows, delimiter };
}

interface WithInfo {
  record: string[];
  info: { lines: number };
}

/** Streams data rows (header skipped) with their spreadsheet row number. */
export async function* readRows(path: string): AsyncGenerator<{ row: number; values: string[] }> {
  const delimiter = await sniff(path);
  const records = createReadStream(path).pipe(parser(delimiter, true));
  let first = true;
  for await (const { record, info } of records as AsyncIterable<WithInfo>) {
    if (first) {
      first = false;
      continue;
    }
    // info.lines = the line the record ends on = its spreadsheet row for one-line records.
    yield { row: info.lines, values: record };
  }
}

// ── CSV writing (errors report) ─────────────────────────────────────────

/**
 * One CSV cell. Cells starting with = + - @ (or tab / CR) are prefixed with ' so spreadsheet
 * apps show them as text instead of running them as formulas (PRD §8).
 */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function csvLine(values: string[]): string {
  return `${values.map(csvCell).join(',')}\r\n`;
}

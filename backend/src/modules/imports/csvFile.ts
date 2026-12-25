// CSV reading for imports: type sniffing, header + preview inspection, and record streaming.
// Excel workbooks are refused (no audited parser yet; see docs/BACKLOG.md).
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { pipeline, type Readable, Transform } from 'node:stream';
import { parse } from 'csv-parse';
import { AppError } from '../../utils/AppError.js';

export const EXCEL_HINT = 'Excel files: open in Excel and use File → Save As → CSV (UTF-8)';
const EXCEL_EXTENSIONS = /\.(xlsx|xlsm|xlsb|xls|ods|numbers)$/i;
const MAX_COLUMNS = 100;
const PREVIEW_ROWS = 20;
/** Cells kept from beyond the header row's width: enough to see what is wrong with the row. */
const MAX_SURPLUS_CELLS = 10;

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

export type Delimiter = ',' | ';' | '\t';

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
    // The header line, without its quoted parts: a delimiter inside quotes is just text.
    const firstLine =
      head
        .toString('utf8')
        .replace(/"[^"]*"/g, '')
        .split(/[\r\n]+/)
        .find((line) => line.replace('\uFEFF', '').trim() !== '') ?? '';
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

/** Refuses a file that is not UTF-8 text, wherever in the file that shows. */
function textOnly(): Transform {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const refuse = () =>
    invalidFile(
      'This file is not a UTF-8 text file. In your spreadsheet, use Save As → CSV (UTF-8) and upload it again.',
    );
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      try {
        decoder.decode(chunk, { stream: true });
      } catch {
        callback(refuse());
        return;
      }
      if (chunk.includes(0)) callback(refuse());
      else callback(null, chunk);
    },
    flush(callback) {
      try {
        decoder.decode();
        callback();
      } catch {
        callback(refuse());
      }
    },
  });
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

/** Makes `base` unique among the names already in `used` (letter case ignored). */
export function uniqueName(base: string, used: Set<string>): string {
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base} (${String(n)})`;
  used.add(name.toLowerCase());
  return name;
}

/** Unique, non-empty header names: blanks become "Column 3", repeats "Phone (2)". */
export function cleanHeaders(raw: string[]): string[] {
  const used = new Set<string>();
  return raw.map((value, i) =>
    uniqueName(value.replace(/\s+/g, ' ').trim().slice(0, 100) || `Column ${String(i + 1)}`, used),
  );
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
    // pipeline() hands a read error to the loop below (which throws it) and closes the file.
    const records = pipeline(
      createReadStream(path),
      textOnly(),
      parser(delimiter),
      () => undefined,
    );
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

export interface CsvRow {
  /** Row number as a spreadsheet shows it (the header is row 1). */
  row: number;
  values: string[];
}

/**
 * The cells of a row worth keeping. A small file can hold rows of tens of thousands of cells
 * (",,,,"): a batch of those, and the rows reported from it, would fill the server's memory and
 * the database. So blank cells at the end go, and of the cells the header row has no column for
 * only the first few with text stay, which still makes the row invalid (importRows.ts).
 */
function usefulCells(record: string[], width: number): string[] {
  const values = record.slice(0, width);
  for (let i = width, kept = 0; i < record.length && kept < MAX_SURPLUS_CELLS; i += 1) {
    const value = record[i] ?? '';
    if (value.trim() === '') continue;
    values.push(value);
    kept += 1;
  }
  while (values.length > 0 && values.at(-1) === '') values.pop();
  return values;
}

/** Streams the data rows of a file already accepted by inspectCsv (header skipped). */
export async function* readRows(
  source: Readable,
  delimiter: Delimiter,
): AsyncGenerator<CsvRow, void, undefined> {
  const records = pipeline(source, parser(delimiter, true), () => undefined);
  let width: number | null = null; // columns in the header row
  let breaksInCells = 0;
  for await (const { record, info } of records as AsyncIterable<WithInfo>) {
    // info.lines counts every line break so far, also those inside quoted cells (\r\n as two).
    // A spreadsheet shows such a record as one row, so those breaks are taken off again.
    for (const value of record) breaksInCells += value.match(/[\r\n]/g)?.length ?? 0;
    if (width === null) {
      width = record.length;
      continue;
    }
    yield { row: info.lines - breaksInCells, values: usefulCells(record, width) };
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

/** Undoes csvCell's quote mark, so a file Scoop wrote can be corrected and imported again. */
export function plainCell(value: string): string {
  return value.replace(/^'(?=[=+\-@\t\r])/, '');
}

export function csvLine(values: string[]): string {
  return `${values.map(csvCell).join(',')}\r\n`;
}

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { csvCell, type CsvRow, inspectCsv, plainCell, readRows } from './csvFile.js';

let dir = '';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'scoop-csv-test-'));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function save(content: string | Buffer): string {
  const path = join(dir, 'file.csv');
  writeFileSync(path, content);
  return path;
}
const inspect = (content: string | Buffer, maxRows = 100) => inspectCsv(save(content), maxRows);

/** The rows as the importer reads them, with the file arriving in pieces of `size` bytes. */
async function rows(content: string, size = 7): Promise<CsvRow[]> {
  const { delimiter } = await inspect(content);
  const bytes = Buffer.from(content);
  const pieces = Array.from({ length: Math.ceil(bytes.length / size) }, (_, i) =>
    bytes.subarray(i * size, (i + 1) * size),
  );
  const result: CsvRow[] = [];
  for await (const row of readRows(Readable.from(pieces), delimiter)) result.push(row);
  return result;
}

describe('reading CSV files', () => {
  it('reads quotes, commas, escaped quotes and line breaks inside cells', async () => {
    const csv = 'Name,Notes\r\n"Rao, Asha","She said ""call me""\r\nafter 6 pm"\r\nÅsa – ₹,ok\r\n';
    expect((await rows(csv)).map((r) => r.values)).toEqual([
      ['Rao, Asha', 'She said "call me"\r\nafter 6 pm'],
      ['Åsa – ₹', 'ok'],
    ]);
  });

  it.each([
    ['\n', 'LF'],
    ['\r\n', 'CRLF'],
  ])('numbers rows as a spreadsheet does (%j)', async (eol) => {
    // Row 2 holds two line breaks, row 3 is blank.
    const csv = ['Name,"No\ntes"', '"A","x', 'y', 'z"', '', 'B,1', 'C,2'].join(eol);
    expect((await rows(csv)).map((r) => [r.row, r.values[0]])).toEqual([
      [2, 'A'],
      [4, 'B'],
      [5, 'C'],
    ]);
  });

  it('finds the delimiter, also when a quoted header holds another one', async () => {
    expect((await inspect('"Name, full";Phone\nAsha;98200 00001')).headers).toEqual([
      'Name, full',
      'Phone',
    ]);
    expect((await inspect('\uFEFFName\tPhone\nAsha\t98200 00001')).headers).toEqual([
      'Name',
      'Phone',
    ]);
  });

  it('refuses empty, malformed and non-text files with a clear message', async () => {
    const message = async (content: string | Buffer) => {
      const error: unknown = await inspect(content).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toMatchObject({ statusCode: 400, code: 'IMPORT_INVALID_FILE' });
      return (error as Error).message;
    };
    expect(await message('')).toContain('no rows');
    expect(await message('Name,Phone\n\n , \n')).toContain('no rows');
    // A quote that is never closed.
    expect(await message('Name,Phone\n"Asha,98200 00001\nRavi,98200 00002')).toContain(
      "couldn't read this CSV",
    );
    expect(await message('Name,Phone\n"Asha"x,98200 00001')).toContain('around line 2');
    // Windows-1252 and UTF-16 would turn names into garbage; also deep in the file.
    expect(await message(Buffer.from('Name,Phone\nJos\xe9,98200 00001', 'latin1'))).toContain(
      'not a UTF-8 text file',
    );
    const late = Buffer.concat([
      Buffer.from(`Name,Phone\n${'Asha,98200 00001\n'.repeat(5_000)}`),
      Buffer.from([0x4d, 0x5a, 0x00, 0x01]),
    ]);
    const error: unknown = await inspect(late, 10_000).catch((e: unknown) => e);
    expect((error as Error).message).toContain('not a UTF-8 text file');
    expect(await message(Buffer.from('Name,Phone\nA,1', 'utf16le'))).toContain('not a text CSV');
    expect(await message(`${'c,'.repeat(100)}c\n1`)).toContain('more than 100 columns');
  });

  it('accepts exactly the row limit and refuses one more', async () => {
    const file = (n: number) => `Phone\n${'98200 00001\n'.repeat(n)}`;
    expect((await inspect(file(50_000), 50_000)).totalRows).toBe(50_000);
    await expect(inspect(file(50_001), 50_000)).rejects.toMatchObject({
      message: 'This file has more than 50,000 rows. Split it into smaller files.',
    });
  });

  it('keeps only the useful cells of rows far wider than the header row', async () => {
    const wide = ','.repeat(60_000);
    const csv = `Name,City\nBlank${wide}\nLate${wide}x\nMany${',y'.repeat(30_000)}\nShort`;
    const read = await rows(csv, 64 * 1024);
    expect(read.map((r) => r.values)).toEqual([
      ['Blank'],
      ['Late', '', 'x'], // still wider than the header, so still reported as invalid
      ['Many', ...Array.from({ length: 11 }, () => 'y')],
      ['Short'],
    ]);
  });

  it('undoes the quote mark it puts before formula-like cells', () => {
    for (const value of ['+919820000001', '=SUM(A1)', '-5', '@x']) {
      expect(plainCell(csvCell(value))).toBe(value);
    }
    expect(plainCell("'quoted'")).toBe("'quoted'");
    expect(plainCell("O'Neil")).toBe("O'Neil");
  });
});

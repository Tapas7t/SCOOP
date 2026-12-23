import { EXCEL_HINT, MAX_UPLOAD_MB } from './types';

export const STEPS = [
  'Upload',
  'Map columns',
  'Check rows',
  'Confirm',
  'Import',
  'Results',
] as const;

/** Client-side check (the server checks again): .csv only, size limit. */
export function checkFile(file: File): string | null {
  if (/\.(xlsx|xlsm|xlsb|xls|ods|numbers)$/i.test(file.name)) {
    return `Excel files can't be imported yet. ${EXCEL_HINT}, then upload the CSV.`;
  }
  if (!/\.csv$/i.test(file.name)) return `Choose a .csv file. ${EXCEL_HINT}.`;
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
    return `This file is larger than ${String(MAX_UPLOAD_MB)} MB. Split it into smaller files.`;
  }
  if (file.size === 0) return 'This file is empty.';
  return null;
}

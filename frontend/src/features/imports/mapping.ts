import { IMPORT_FIELDS, type ImportJob, type ImportMapping } from './types';

/** Starting mapping: what the server suggested (only headers that exist in this file). */
export function applyMappingDefaults(job: ImportJob): ImportMapping {
  const headers = new Set(job.headers);
  const suggested = job.suggestedMapping;
  return Object.fromEntries(
    IMPORT_FIELDS.map((f) => {
      const h = suggested?.[f] ?? null;
      return [f, h !== null && headers.has(h) ? h : null];
    }),
  ) as ImportMapping;
}

import { type ImportJob, type ImportMapping, MAPPING_TARGETS, type MappingTarget } from './types';

/** Every field unmapped. */
export function emptyMapping(): ImportMapping {
  return Object.fromEntries(MAPPING_TARGETS.map((t) => [t, null])) as ImportMapping;
}

/** Only the columns this file really has. */
function onlyHeadersOf(
  job: ImportJob,
  suggested: Partial<ImportMapping> | undefined,
): ImportMapping {
  const headers = new Set(job.headers);
  const result = emptyMapping();
  for (const target of MAPPING_TARGETS) {
    const header = suggested?.[target] ?? null;
    if (header !== null && headers.has(header)) result[target] = header;
  }
  return result;
}

/** Starting mapping: the columns the server is sure about. */
export const applyMappingDefaults = (job: ImportJob) => onlyHeadersOf(job, job.suggestedMapping);

/**
 * Columns that may belong to a field: offered next to it, and mapped only when the admin says
 * so. Leaves out fields that are mapped by now, and columns that are in use.
 */
export function openQuestions(
  job: ImportJob,
  mapping: ImportMapping,
): Partial<Record<MappingTarget, string>> {
  const used = new Set(Object.values(mapping));
  const uncertain = onlyHeadersOf(job, job.uncertainMapping);
  const result: Partial<Record<MappingTarget, string>> = {};
  for (const target of MAPPING_TARGETS) {
    const header = uncertain[target];
    if (header === null || mapping[target] !== null || used.has(header)) continue;
    if (!namedAlready(mapping, target)) result[target] = header;
  }
  return result;
}

const isPart = (target: MappingTarget) => target === 'firstName' || target === 'lastName';

function namedAlready(mapping: ImportMapping, target: MappingTarget): boolean {
  if (target === 'name') return mapping.firstName !== null || mapping.lastName !== null;
  return isPart(target) && mapping.name !== null;
}

/** Maps a column. A lead has one name: a full name replaces first and last name, and back. */
export function setColumn(
  mapping: ImportMapping,
  target: MappingTarget,
  header: string | null,
): ImportMapping {
  const next = { ...mapping, [target]: header };
  if (header !== null && target === 'name') {
    next.firstName = null;
    next.lastName = null;
  }
  if (header !== null && isPart(target)) next.name = null;
  return next;
}

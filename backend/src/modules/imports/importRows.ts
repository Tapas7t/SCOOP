// Turns the rows of an import file into leads-to-be, or says why a row can't be one. Used by
// both the check before an import and the import itself, so they can't disagree.
//
// Duplicate policy (PRD IMP-5), unchanged from the first version of imports:
//   - Contacts are compared in their stored form: phones as E.164, emails in lower case.
//   - A row is a duplicate when its phone OR its email matches.
//   - Earlier row in the same file: the first row wins, later ones are always skipped.
//   - Lead already in this business (not deleted): matched by phone first, then by email. The
//     admin chooses to skip those rows or to update that lead; its phone and email never change.
import { z } from 'zod';
import { typedPhoneToE164 } from '../../utils/phone.js';
import { Lead, type LeadDocument } from '../leads/lead.model.js';
import { NOTE_MAX_LENGTH } from '../leads/lead.rules.js';
import { type CsvRow, plainCell } from './csvFile.js';
import {
  type ImportField,
  type ImportMapping,
  MAPPING_TARGETS,
  type MappingTarget,
} from './import.model.js';

export const MAX_EXTRA_FIELDS = 30;
const MAX_EXTRA_LENGTH = 500;
/** The lead model's own limits. */
const MAX_LENGTH = { name: 120, city: 100, source: 60, notes: NOTE_MAX_LENGTH } as const;
const LABEL = { name: 'Name', city: 'City', source: 'Source', notes: 'Notes' } as const;

export interface Candidate {
  row: number;
  values: string[];
  /** For a new lead: the row's name, or its phone / email when the row has none. */
  name: string;
  /** True only when the row itself gave a name (never the phone / email stand-in). */
  hasName: boolean;
  phone: string | null;
  email: string | null;
  city: string | null;
  source: string | null;
  notes: string | null;
  extra: Record<string, string>;
}

export interface Issue {
  row: number;
  kind: 'failed' | 'duplicate' | 'error';
  reason: string;
  values: string[];
}

export interface RowRules {
  headers: string[];
  mapping: ImportMapping;
  keepExtra: boolean;
  country: string;
}

/** A key the lead's `extra` map accepts; two headers never share one. */
function extraKey(header: string, used: Set<string>): string {
  const base = header.replace(/[^A-Za-z0-9 _-]/g, '_').slice(0, 50) || 'Column';
  let key = base;
  for (let n = 2; used.has(key); n += 1) key = `${base.slice(0, 45)} ${String(n)}`;
  used.add(key);
  return key;
}

/** Unmapped columns kept as extra fields, and those that don't fit (30 at most). */
export function extraColumns(rules: Pick<RowRules, 'headers' | 'mapping' | 'keepExtra'>) {
  const mapped = new Set(Object.values(rules.mapping));
  const free = rules.headers.map((header, index) => ({ header, index }));
  const unmapped = rules.keepExtra ? free.filter(({ header }) => !mapped.has(header)) : [];
  const used = new Set<string>();
  const kept = unmapped.slice(0, MAX_EXTRA_FIELDS).map(({ header, index }) => ({
    key: extraKey(header, used),
    header,
    index,
  }));
  return { kept, dropped: unmapped.slice(MAX_EXTRA_FIELDS).map(({ header }) => header) };
}

const emailCheck = z.email();

export function createRowReader(rules: RowRules) {
  const at = new Map(rules.headers.map((header, i) => [header, i]));
  const column = Object.fromEntries(
    MAPPING_TARGETS.map((target) => {
      const header = rules.mapping[target];
      return [target, header === null ? undefined : at.get(header)];
    }),
  ) as Record<MappingTarget, number | undefined>;
  const extras = extraColumns(rules).kept;
  // Which row used each contact first. Row numbers, so a batch that runs again (or a run that
  // resumes) doesn't take its own rows for duplicates.
  const phones = new Map<string, number>();
  const emails = new Map<string, number>();

  const cell = (values: string[], target: MappingTarget) => {
    const index = column[target];
    return index === undefined ? '' : plainCell((values[index] ?? '').trim());
  };

  /** What the row says for each lead field, tidied but not yet checked. */
  function fieldsOf(values: string[]): Record<ImportField, string> {
    const parts = [cell(values, 'firstName'), cell(values, 'lastName')].filter(Boolean);
    const rawPhone = cell(values, 'phone');
    return {
      name: parts.length > 0 ? parts.join(' ') : cell(values, 'name'),
      phone: rawPhone === '' ? '' : (typedPhoneToE164(rawPhone, rules.country) ?? rawPhone),
      email: cell(values, 'email').toLowerCase(),
      city: cell(values, 'city'),
      source: cell(values, 'source'),
      notes: cell(values, 'notes'),
    };
  }

  function read({ row, values }: CsvRow): Candidate | Issue {
    const problems: string[] = [];
    if (values.slice(rules.headers.length).some((v) => v.trim() !== '')) {
      problems.push('More cells than the header row (put text with commas in quotes)');
    }
    const fields = fieldsOf(values);
    // fieldsOf returns the E.164 form, or the cell as it was when it isn't a valid number.
    const phone = fields.phone === '' ? null : typedPhoneToE164(fields.phone, rules.country);
    if (fields.phone !== '' && phone === null) problems.push('Invalid phone number');
    const email = fields.email === '' ? null : fields.email;
    if (email !== null && (email.length > 254 || !emailCheck.safeParse(email).success)) {
      problems.push('Invalid email address');
    }
    if (fields.phone === '' && email === null) problems.push('Phone or email is required');
    for (const field of ['name', 'city', 'source', 'notes'] as const) {
      if (fields[field].length > MAX_LENGTH[field]) {
        problems.push(
          `${LABEL[field]} is longer than ${MAX_LENGTH[field].toLocaleString('en-IN')} characters`,
        );
      }
    }
    const extra: Record<string, string> = {};
    for (const { key, header, index } of extras) {
      const value = plainCell((values[index] ?? '').trim());
      if (value.length > MAX_EXTRA_LENGTH) {
        problems.push(`"${header}" is longer than ${String(MAX_EXTRA_LENGTH)} characters`);
      } else if (value !== '') extra[key] = value;
    }
    if (problems.length > 0) {
      return { row, kind: 'failed', reason: problems.join('; ').slice(0, 300), values };
    }

    const earlier = (seen: Map<string, number>, key: string | null) => {
      const first = key === null ? undefined : seen.get(key);
      return first === row ? undefined : first;
    };
    const phoneRow = earlier(phones, phone);
    const firstRow = phoneRow ?? earlier(emails, email);
    if (firstRow !== undefined) {
      const what = phoneRow === undefined ? 'email' : 'phone';
      return {
        row,
        kind: 'duplicate',
        reason: `Same ${what} as row ${String(firstRow)} in this file`,
        values,
      };
    }
    if (phone !== null) phones.set(phone, row);
    if (email !== null) emails.set(email, row);

    return {
      row,
      values,
      name: fields.name !== '' ? fields.name : (phone ?? email ?? 'Unnamed lead').slice(0, 120),
      hasName: fields.name !== '',
      phone,
      email,
      city: fields.city || null,
      source: fields.source || null,
      notes: fields.notes || null,
      extra,
    };
  }

  return { read, fieldsOf };
}

type ExistingLead = Pick<LeadDocument, '_id' | 'phoneE164' | 'email' | 'extra'>;

/**
 * Looks these rows up among the live leads of the current business (the tenantScope plugin adds
 * the tenant). Returns a finder: the lead a row matches, by phone first and then by email.
 */
export async function findExistingLeads(
  candidates: Candidate[],
): Promise<(c: Candidate) => { lead: ExistingLead; by: 'phone' | 'email' } | null> {
  const phones = candidates.flatMap((c) => (c.phone ? [c.phone] : []));
  const emails = candidates.flatMap((c) => (c.email ? [c.email] : []));
  const found: ExistingLead[] =
    phones.length + emails.length === 0
      ? []
      : await Lead.find({
          isDeleted: false,
          $or: [{ phoneE164: { $in: phones } }, { email: { $in: emails } }],
        }).select('_id phoneE164 email extra');
  const byPhone = new Map(found.flatMap((l) => (l.phoneE164 ? [[l.phoneE164, l] as const] : [])));
  const byEmail = new Map(found.flatMap((l) => (l.email ? [[l.email, l] as const] : [])));
  return (c) => {
    const phoneMatch = c.phone === null ? undefined : byPhone.get(c.phone);
    if (phoneMatch) return { lead: phoneMatch, by: 'phone' };
    const emailMatch = c.email === null ? undefined : byEmail.get(c.email);
    return emailMatch ? { lead: emailMatch, by: 'email' } : null;
  };
}

export const existingReason = (by: 'phone' | 'email') => `Already a lead in Scoop (same ${by})`;

// The database's duplicate-lead guard (live_phone_unique, live_email_unique in lead.model.ts):
// checks that it really exists, and finds the data that stops MongoDB from building it.
// Used by server start (production refuses to run without the guard) and by
// `npm run db:migrate-lead-indexes`. Both read every business, so the caller runs them inside
// withoutTenantScope; counts are grouped per business, so two businesses never "share" a value.
import mongoose from 'mongoose';
import { describeDbError } from '../../config/db.js';
import { logger } from '../../utils/logger.js';
import { LIVE_EMAIL_INDEX, LIVE_PHONE_INDEX, Lead } from './lead.model.js';

export const DUPLICATE_GUARD_INDEXES = [LIVE_PHONE_INDEX, LIVE_EMAIL_INDEX] as const;

export interface SharedContacts {
  /** Phone numbers on more than one live lead of the same business. */
  phones: number;
  /** Emails on more than one live lead of the same business. */
  emails: number;
  /** Businesses with at least one of those. */
  businesses: number;
}

/** Read-only: counts what would break the unique indexes. Never returns the values. */
export async function findSharedContacts(): Promise<SharedContacts> {
  const shared = async (field: 'phoneE164' | 'email') => {
    const [result] = await Lead.aggregate<{ values: number; businesses: unknown[] }>([
      // The same rows the partial indexes cover.
      { $match: { isDeleted: false, [field]: { $gt: '' } } },
      { $group: { _id: { tenantId: '$tenantId', value: `$${field}` }, leads: { $sum: 1 } } },
      { $match: { leads: { $gt: 1 } } },
      { $group: { _id: null, values: { $sum: 1 }, businesses: { $addToSet: '$_id.tenantId' } } },
    ]).allowDiskUse(true);
    return { values: result?.values ?? 0, businesses: (result?.businesses ?? []).map(String) };
  };
  const [phones, emails] = await Promise.all([shared('phoneE164'), shared('email')]);
  return {
    phones: phones.values,
    emails: emails.values,
    businesses: new Set([...phones.businesses, ...emails.businesses]).size,
  };
}

/** Names of the guard indexes that are missing (or not unique). Empty when the guard is on. */
export async function missingDuplicateGuard(): Promise<string[]> {
  let present: { name?: string; unique?: boolean }[];
  try {
    present = await Lead.collection.indexes();
  } catch (error) {
    // A database with no leads collection yet has no indexes either.
    if ((error as { codeName?: unknown }).codeName === 'NamespaceNotFound')
      return [...DUPLICATE_GUARD_INDEXES];
    throw error;
  }
  return DUPLICATE_GUARD_INDEXES.filter(
    (name) => !present.some((index) => index.name === name && index.unique === true),
  );
}

/**
 * Builds the lead indexes now (rather than in the background) and reports what is still
 * missing. A failed build is logged with its reason; it never throws.
 */
export async function ensureDuplicateGuard(): Promise<string[]> {
  try {
    await Lead.createIndexes();
  } catch (error) {
    logger.error('Building the duplicate-lead indexes failed', describeDbError(error));
  }
  return missingDuplicateGuard();
}

/**
 * Stops Mongoose from creating collections or building indexes by itself. Call before
 * connecting (Mongoose reads these once the connection opens): the migration's --check must
 * not change the database, and its real run builds the indexes explicitly.
 */
export function disableAutomaticIndexBuilds(): void {
  mongoose.set('autoIndex', false);
  mongoose.set('autoCreate', false);
}

export interface MigrationOutcome {
  ok: boolean;
  /** What to print: counts and index names only, never phone numbers or emails. */
  lines: string[];
}

const missingLine = (missing: string[]) =>
  `Missing indexes: ${missing.length > 0 ? missing.join(', ') : 'none'}.`;

/**
 * `npm run db:migrate-lead-indexes` (see the script). checkOnly: reads only. Otherwise stops on
 * duplicates, else builds the indexes and confirms they exist. Re-runnable: indexes already
 * built are left as they are. Runs across every business (call inside withoutTenantScope).
 */
export async function migrateLeadIndexes(options: {
  checkOnly: boolean;
}): Promise<MigrationOutcome> {
  const shared = await findSharedContacts();
  const missing = await missingDuplicateGuard();
  if (shared.phones + shared.emails > 0) {
    return {
      ok: false,
      lines: [
        `Duplicates found: ${String(shared.phones)} phone number(s) and ${String(shared.emails)} ` +
          'email(s) are each on more than one live lead of the same business ' +
          `(${String(shared.businesses)} business(es)). Merge or delete those leads (Leads → ` +
          'search the number or email), then run this again.',
        missingLine(missing),
      ],
    };
  }
  if (options.checkOnly) return { ok: true, lines: ['No duplicates found.', missingLine(missing)] };

  try {
    await Lead.createIndexes();
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return {
      ok: false,
      lines: [
        code === 11000
          ? 'Index build stopped: a duplicate was created while it ran. Run this again.'
          : `Index build failed: ${JSON.stringify(describeDbError(error))}`,
        missingLine(await missingDuplicateGuard()),
      ],
    };
  }
  const still = await missingDuplicateGuard();
  if (still.length > 0) {
    return { ok: false, lines: [`Index build finished but ${missingLine(still).toLowerCase()}`] };
  }
  return {
    ok: true,
    lines: ['Lead indexes are up to date (live_phone_unique, live_email_unique).'],
  };
}

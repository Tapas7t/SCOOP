// `npm run db:migrate-lead-indexes`: the --check run changes nothing (no collection, no index),
// the real run builds the indexes explicitly, and both are safe to run again after a failure.
// Like the script, this file switches Mongoose's automatic index builds and collection
// creation off before connecting. It calls the script's logic directly: it never runs the
// script itself, which would read the real .env.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withoutTenantScope } from '../../db/tenantContext.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { LIVE_EMAIL_INDEX, LIVE_PHONE_INDEX, Lead } from './lead.model.js';
import { disableAutomaticIndexBuilds, migrateLeadIndexes } from './leadIndexes.js';
import { Types } from 'mongoose';

beforeAll(async () => {
  disableAutomaticIndexBuilds();
  await startMemoryMongo();
}, 180_000);

afterAll(async () => {
  await stopMemoryMongo();
});

const migrate = (checkOnly: boolean) =>
  withoutTenantScope('test: lead index migration', () => migrateLeadIndexes({ checkOnly }));

/** The database's own view: does the leads collection exist, and which indexes does it have. */
async function state() {
  const db = Lead.db.db;
  if (!db) throw new Error('not connected');
  const exists = (await db.listCollections({ name: Lead.collection.collectionName }).toArray())
    .length;
  const indexes = exists > 0 ? (await Lead.collection.indexes()).map((i) => i.name).sort() : [];
  return { exists: exists > 0, indexes };
}

const tenantA = new Types.ObjectId();
const tenantB = new Types.ObjectId();
const raw = (tenantId: Types.ObjectId, fields: Record<string, unknown>) => ({
  tenantId,
  name: 'Raw',
  phoneE164: null,
  email: null,
  isDeleted: false,
  ...fields,
});

describe('lead index migration', () => {
  it('connecting with automatic builds off created no collection and no index', async () => {
    expect(await state()).toEqual({ exists: false, indexes: [] });
  });

  it('--check on an empty database reports and changes nothing', async () => {
    const before = await state();
    const outcome = await migrate(true);
    expect(outcome).toEqual({
      ok: true,
      lines: ['No duplicates found.', `Missing indexes: ${LIVE_PHONE_INDEX}, ${LIVE_EMAIL_INDEX}.`],
    });
    expect(await state()).toEqual(before);
  });

  it('--check reports duplicates and missing indexes, and changes nothing', async () => {
    await Lead.collection.insertMany([
      raw(tenantA, { phoneE164: '+919400000001' }),
      raw(tenantA, { phoneE164: '+919400000001' }),
      raw(tenantB, { phoneE164: '+919400000001' }), // other business: not a duplicate
      raw(tenantB, { email: 'same@mig.example' }),
      raw(tenantB, { email: 'same@mig.example' }),
    ]);
    const before = await state();
    expect(before).toEqual({ exists: true, indexes: ['_id_'] });
    const outcome = await migrate(true);
    expect(outcome.ok).toBe(false);
    expect(outcome.lines).toEqual([
      expect.stringContaining('1 phone number(s) and 1 email(s)'),
      `Missing indexes: ${LIVE_PHONE_INDEX}, ${LIVE_EMAIL_INDEX}.`,
    ]);
    expect(outcome.lines[0]).toContain('(2 business(es))');
    // Counts only: the values never appear.
    expect(outcome.lines.join(' ')).not.toMatch(/\+919400000001|same@mig\.example/);
    expect(await state()).toEqual(before);
  });

  it('the real run stops on duplicates without building anything', async () => {
    const before = await state();
    expect((await migrate(false)).ok).toBe(false);
    expect(await state()).toEqual(before);
  });

  it('once duplicates are resolved, the real run builds the indexes; --check confirms', async () => {
    await Lead.collection.updateMany(
      { tenantId: tenantA, phoneE164: '+919400000001' },
      { $set: { isDeleted: true } },
    );
    await Lead.collection.updateMany(
      { tenantId: tenantB, email: 'same@mig.example' },
      { $set: { isDeleted: true } },
    );
    const outcome = await migrate(false);
    expect(outcome).toEqual({
      ok: true,
      lines: ['Lead indexes are up to date (live_phone_unique, live_email_unique).'],
    });
    const after = await state();
    expect(after.indexes).toEqual(expect.arrayContaining([LIVE_PHONE_INDEX, LIVE_EMAIL_INDEX]));
    expect(await migrate(true)).toEqual({
      ok: true,
      lines: ['No duplicates found.', 'Missing indexes: none.'],
    });
    // And the database now refuses a duplicate.
    await expect(
      Lead.collection.insertOne(raw(tenantB, { phoneE164: '+919400000001' })),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('is safe to run again after a partial failure, and when already done', async () => {
    // Partial state: one guard index lost, and a duplicate for it appears.
    await Lead.collection.dropIndex(LIVE_EMAIL_INDEX);
    const dup = await Lead.collection.insertMany([
      raw(tenantA, { email: 'again@mig.example' }),
      raw(tenantA, { email: 'again@mig.example' }),
    ]);
    const partial = await state();
    expect(partial.indexes).toContain(LIVE_PHONE_INDEX);
    expect(partial.indexes).not.toContain(LIVE_EMAIL_INDEX);

    const stopped = await migrate(false);
    expect(stopped.ok).toBe(false);
    expect(stopped.lines[1]).toBe(`Missing indexes: ${LIVE_EMAIL_INDEX}.`);
    expect(await state()).toEqual(partial); // the index that exists is untouched

    await Lead.collection.updateOne({ _id: dup.insertedIds[1] }, { $set: { isDeleted: true } });
    expect((await migrate(false)).ok).toBe(true);
    const done = await state();
    expect(done.indexes).toEqual(expect.arrayContaining([LIVE_PHONE_INDEX, LIVE_EMAIL_INDEX]));

    // Running it again changes nothing.
    expect((await migrate(false)).ok).toBe(true);
    expect(await state()).toEqual(done);
  });
});

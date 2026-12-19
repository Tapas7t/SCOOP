// The duplicate-lead guard's checks: what server start and the migration rely on.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withoutTenantScope } from '../../db/tenantContext.js';
import { makeTenant } from '../../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { LIVE_PHONE_INDEX, Lead } from './lead.model.js';
import { ensureDuplicateGuard, findSharedContacts, missingDuplicateGuard } from './leadIndexes.js';

beforeAll(async () => {
  await startMemoryMongo();
}, 180_000);

afterAll(async () => {
  await stopMemoryMongo();
});

const unscoped = <T>(fn: () => Promise<T>) => withoutTenantScope('test: lead indexes', fn);

describe('duplicate-lead guard', () => {
  it('is on after start', async () => {
    expect(await unscoped(() => missingDuplicateGuard())).toEqual([]);
  });

  it('reports a guard that cannot be built, counts what blocks it, and recovers', async () => {
    const a = await makeTenant('Index A');
    const b = await makeTenant('Index B');
    await Lead.collection.dropIndex(LIVE_PHONE_INDEX);
    expect(await unscoped(() => missingDuplicateGuard())).toEqual([LIVE_PHONE_INDEX]);

    const lead = (tenantId: unknown, phone: string, extra: Record<string, unknown> = {}) => ({
      tenantId,
      name: 'Raw',
      phoneE164: phone,
      email: null,
      isDeleted: false,
      ...extra,
    });
    const inserted = await Lead.collection.insertMany([
      lead(a._id, '+919500000001'),
      lead(a._id, '+919500000001'), // a real duplicate in business A
      lead(b._id, '+919500000001'), // same number, other business: not a duplicate
      lead(a._id, '+919500000002'),
      lead(a._id, '+919500000002', { isDeleted: true }), // deleted: doesn't count
    ]);
    expect(await unscoped(() => findSharedContacts())).toEqual({
      phones: 1,
      emails: 0,
      businesses: 1,
    });
    // The build fails (logged), and the guard is reported missing rather than assumed.
    expect(await unscoped(() => ensureDuplicateGuard())).toEqual([LIVE_PHONE_INDEX]);

    // Once the duplicate is resolved the guard builds.
    await Lead.collection.updateOne(
      { _id: inserted.insertedIds[1] },
      { $set: { isDeleted: true } },
    );
    expect(await unscoped(() => findSharedContacts())).toEqual({
      phones: 0,
      emails: 0,
      businesses: 0,
    });
    expect(await unscoped(() => ensureDuplicateGuard())).toEqual([]);
  });
});

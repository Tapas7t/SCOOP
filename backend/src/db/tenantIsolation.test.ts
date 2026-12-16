import { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Tenant } from '../modules/tenants/tenant.model.js';
import { User } from '../modules/users/user.model.js';
import { startMemoryMongo, stopMemoryMongo } from '../test/memoryMongo.js';
import { AppError } from '../utils/AppError.js';
import { assertTenantResource } from '../utils/assertTenantResource.js';
import { logger } from '../utils/logger.js';
import { TenantScopeError } from './plugins/tenantScope.js';
import {
  getTenantContext,
  runWithTenant,
  type TenantContext,
  withoutTenantScope,
} from './tenantContext.js';

let ctxA: TenantContext;
let ctxB: TenantContext;
let tenantA: Types.ObjectId;
let tenantB: Types.ObjectId;
let bAgentId: string;

const inA = <T>(fn: () => T) => runWithTenant(ctxA, fn);
const inB = <T>(fn: () => T) => runWithTenant(ctxB, fn);

beforeAll(async () => {
  await startMemoryMongo();
  const [a, b] = await Tenant.create([
    { name: 'Acme Realty', slug: 'acme-realty' },
    { name: 'Bright Coaching', slug: 'bright-coaching' },
  ]);
  if (!a || !b) throw new Error('tenant setup failed');
  tenantA = a._id;
  tenantB = b._id;
  ctxA = { tenantId: tenantA.toString(), userId: null, role: 'system' };
  ctxB = { tenantId: tenantB.toString(), userId: null, role: 'system' };

  await inA(() =>
    User.create([
      { name: 'A Admin', email: 'admin@a.example', role: 'admin', status: 'active' },
      { name: 'A Agent 1', email: 'agent1@a.example', role: 'agent', status: 'active' },
      { name: 'A Agent 2', email: 'agent2@a.example', role: 'agent', status: 'active' },
    ]),
  );
  const bUsers = await inB(() =>
    User.create([
      { name: 'B Admin', email: 'admin@b.example', role: 'admin', status: 'active' },
      { name: 'B Agent', email: 'agent@b.example', role: 'agent', status: 'active' },
    ]),
  );
  bAgentId = bUsers[1]?._id.toString() ?? '';
}, 180_000); // The first run downloads the mongod binary.

afterAll(async () => {
  await stopMemoryMongo();
});

describe('tenant context', () => {
  it('runWithTenant exposes the context and rejects a malformed tenantId', async () => {
    expect(await runWithTenant(ctxA, () => getTenantContext()?.tenantId)).toBe(ctxA.tenantId);
    expect(getTenantContext()).toBeUndefined();
    expect(() => runWithTenant({ ...ctxA, tenantId: 'aaaaaaaaaaaa' }, () => 1)).toThrow();
  });

  it('a lazy query returned from the callback still runs inside the context', async () => {
    // No async/await in the callback: the Query is executed by runWithTenant itself.
    const users = await runWithTenant(ctxB, () => User.find());
    expect(users).toHaveLength(2);
  });
});

describe('queries in tenant A see only tenant A', () => {
  it('find / findOne / countDocuments / distinct', async () => {
    await inA(async () => {
      const users = await User.find();
      expect(users).toHaveLength(3);
      expect(users.every((u) => u.tenantId.equals(tenantA))).toBe(true);
      expect(await User.countDocuments()).toBe(3);
      expect(await User.findOne({ email: 'admin@b.example' })).toBeNull();
      expect((await User.distinct('email')).sort()).toEqual([
        'admin@a.example',
        'agent1@a.example',
        'agent2@a.example',
      ]);
    });
  });

  it('a tenantId in the caller filter cannot widen the scope', async () => {
    const found = await inA(() => User.find({ tenantId: tenantB }));
    expect(found.every((u) => u.tenantId.equals(tenantA))).toBe(true);
  });

  it('updates and deletes cannot reach tenant B', async () => {
    await inA(async () => {
      const upd = await User.updateMany({}, { $set: { availability: 'away' } });
      expect(upd.modifiedCount).toBe(3);
      expect(await User.findOneAndUpdate({ _id: bAgentId }, { name: 'hacked' })).toBeNull();
      expect((await User.updateOne({ _id: bAgentId }, { name: 'hacked' })).matchedCount).toBe(0);
      expect((await User.deleteOne({ _id: bAgentId })).deletedCount).toBe(0);
      expect(await User.findOneAndDelete({ _id: bAgentId })).toBeNull();
    });
    const bUsers = await inB(() => User.find());
    expect(bUsers).toHaveLength(2);
    expect(bUsers.every((u) => u.availability === 'available' && u.name !== 'hacked')).toBe(true);
    await inA(() => User.updateMany({}, { $set: { availability: 'available' } }));
  });

  it('tenantId cannot be changed by an update', async () => {
    await inA(async () => {
      await User.updateOne({ email: 'agent2@a.example' }, { $set: { tenantId: tenantB } });
      const user = await User.findOne({ email: 'agent2@a.example' });
      expect(user?.tenantId.equals(tenantA)).toBe(true);
    });
  });
});

describe('writes are stamped and guarded', () => {
  it('create stamps the context tenantId', async () => {
    const created = await inA(() =>
      User.create({ name: 'A Agent 3', email: 'agent3@a.example', role: 'agent' }),
    );
    expect(created.tenantId.equals(tenantA)).toBe(true);
    await inA(() => User.deleteOne({ _id: created._id }));
  });

  it('insertMany stamps the context tenantId', async () => {
    const docs = await inB(() =>
      User.insertMany([{ name: 'B Agent 2', email: 'agent2@b.example', role: 'agent' }]),
    );
    expect(docs[0]?.tenantId.equals(tenantB)).toBe(true);
    await inB(() => User.deleteMany({ email: 'agent2@b.example' }));
  });

  it('refuses to create or save a document for another tenant', async () => {
    await expect(
      inA(() => User.create({ name: 'X', email: 'x@a.example', role: 'agent', tenantId: tenantB })),
    ).rejects.toThrow(TenantScopeError);

    const bDoc = await withoutTenantScope('test: load a tenant B document', () =>
      User.findById(bAgentId),
    );
    if (!bDoc) throw new Error('missing fixture');
    bDoc.name = 'Renamed from A';
    await expect(inA(() => bDoc.save())).rejects.toThrow(TenantScopeError);
  });

  it('refuses bulkWrite and estimatedDocumentCount inside a tenant', async () => {
    await expect(inA(() => User.bulkWrite([{ deleteMany: { filter: {} } }]))).rejects.toThrow(
      TenantScopeError,
    );
    await expect(inA(() => User.estimatedDocumentCount().exec())).rejects.toThrow(TenantScopeError);
  });
});

describe('aggregate', () => {
  it('puts the tenant $match first', async () => {
    await inA(async () => {
      const agg = User.aggregate<{ n: number }>([{ $group: { _id: null, n: { $sum: 1 } } }]);
      const result = await agg;
      expect(agg.pipeline()[0]).toEqual({ $match: { tenantId: tenantA } });
      expect(result[0]?.n).toBe(3);
    });
  });
});

describe('no context', () => {
  it('throws for queries, aggregates and creates', async () => {
    await expect(User.find().exec()).rejects.toThrow(TenantScopeError);
    await expect(User.countDocuments().exec()).rejects.toThrow(TenantScopeError);
    await expect(User.aggregate([{ $match: {} }]).exec()).rejects.toThrow(TenantScopeError);
    await expect(
      User.create({ name: 'Nobody', email: 'nobody@x.example', role: 'agent' }),
    ).rejects.toThrow(TenantScopeError);
  });

  it('withoutTenantScope sees every tenant and logs its reason', async () => {
    const info = vi.spyOn(logger, 'info');
    const all = await withoutTenantScope('test: platform lookup by email', () => User.find());
    expect(all).toHaveLength(5);
    expect(info).toHaveBeenCalledWith('Tenant scope bypassed', {
      reason: 'test: platform lookup by email',
    });
    info.mockRestore();
    expect(() => withoutTenantScope('  ', () => 1)).toThrow();
  });
});

describe('assertTenantResource', () => {
  it("returns 404 for tenant B's document in tenant A", async () => {
    const error = await inA(() => assertTenantResource(User, bAgentId)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
  });

  it('returns the document within the tenant, honouring the extra filter', async () => {
    await inB(async () => {
      const doc = await assertTenantResource(User, bAgentId);
      expect(doc._id.toString()).toBe(bAgentId);
      await expect(assertTenantResource(User, bAgentId, { role: 'admin' })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });
  });

  it('returns 404 for malformed ids', async () => {
    await expect(inA(() => assertTenantResource(User, 'aaaaaaaaaaaa'))).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it('refuses unscoped models and missing context', async () => {
    await expect(inA(() => assertTenantResource(Tenant, tenantA.toString()))).rejects.toThrow(
      /not tenant-scoped/,
    );
    await expect(assertTenantResource(User, bAgentId)).rejects.toThrow(/runWithTenant/);
  });
});

describe('User model', () => {
  it('toJSON hides passwordHash and lock fields; passwordHash is not selected by default', async () => {
    await inA(async () => {
      const created = await User.create({
        name: 'Hash Test',
        email: 'Hash.Test@A.example ',
        role: 'agent',
        passwordHash: '$2b$10$placeholderplaceholderplaceholderplaceholderplace',
        failedLogins: 2,
        // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- mongoose NativeDate typing
        lockUntil: new Date(),
      });
      const json = created.toJSON() as Record<string, unknown>;
      expect(json).not.toHaveProperty('passwordHash');
      expect(json).not.toHaveProperty('failedLogins');
      expect(json).not.toHaveProperty('lockUntil');
      expect(JSON.stringify(created)).not.toContain('placeholder');
      expect(json.email).toBe('hash.test@a.example');

      const reloaded = await User.findById(created._id);
      expect(reloaded?.passwordHash).toBeUndefined();
      const withHash = await User.findById(created._id).select('+passwordHash');
      expect(withHash?.passwordHash).toMatch(/^\$2b\$/);
      await User.deleteOne({ _id: created._id });
    });
  });

  it('email is unique across tenants', async () => {
    await expect(
      inB(() => User.create({ name: 'Dup', email: 'admin@a.example', role: 'agent' })),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('rejects unknown roles (only admin and agent in v1)', async () => {
    await expect(
      // @ts-expect-error -- 'manager' is deliberately not a v1 role
      inA(() => User.create({ name: 'M', email: 'm@a.example', role: 'manager' })),
    ).rejects.toThrow(/role/);
  });
});

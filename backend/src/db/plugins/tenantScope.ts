// Tenant isolation plugin (PRD §5 rule 2). Apply to EVERY tenant-owned schema.
//
// - Adds a required, indexed, immutable tenantId.
// - Adds { tenantId } to every query filter, and puts { $match: { tenantId } } first in aggregates.
// - Stamps tenantId on create/save/insertMany and refuses writes into another tenant.
// - Throws TenantScopeError when there is no tenant context, unless the caller is inside
//   withoutTenantScope(reason, fn) (platform-level work only).
//
// NOT covered (review any use): Model.collection / native driver calls, change streams,
// and $lookup / $unionWith / $graphLookup stages inside aggregates, which read other
// collections unscoped. Add an explicit { tenantId } match to those sub-pipelines.
import { type Aggregate, type Model, type Query, Schema, Types } from 'mongoose';
import { currentScope } from '../tenantContext.js';

export class TenantScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TenantScopeError';
  }
}

// Every query middleware that takes a filter.
const FILTERED_QUERY_OPS = [
  'countDocuments',
  'deleteMany',
  'deleteOne',
  'distinct',
  'find',
  'findOne',
  'findOneAndDelete',
  'findOneAndReplace',
  'findOneAndUpdate',
  'replaceOne',
  'updateMany',
  'updateOne',
] as const;

/**
 * The tenant to scope to, or null when the caller explicitly bypassed scoping.
 * Throws when there is no context at all.
 */
function scopedTenantId(modelName: string, operation: string): Types.ObjectId | null {
  const scope = currentScope();
  if (scope?.kind === 'unscoped') return null;
  if (scope?.kind === 'tenant') return new Types.ObjectId(scope.context.tenantId);
  throw new TenantScopeError(
    `No tenant context for ${modelName}.${operation}(): wrap the call in runWithTenant(), ` +
      'or in withoutTenantScope(reason, fn) for platform-level work',
  );
}

/** Query.op ('find', 'updateOne', ...) exists at runtime but isn't in Mongoose 9's types. */
function queryOp(query: Query<unknown, unknown>): string {
  const { op } = query as unknown as { op?: unknown };
  return typeof op === 'string' ? op : 'query';
}

function sameId(a: unknown, b: Types.ObjectId): boolean {
  return (a instanceof Types.ObjectId || typeof a === 'string') && b.equals(a);
}

export interface TenantScopeOptions {
  /**
   * Default true. false only for collections that also hold platform-level records with no
   * tenant (audit log). Queries in a tenant context still filter by tenantId, so tenants never
   * see those records; unscoped creates may leave tenantId null.
   */
  tenantIdRequired?: boolean;
}

/** A model's attributes plus the tenantId the plugin adds (InferSchemaType can't see it). */
export type WithTenant<T> = T & { tenantId: Types.ObjectId };

export function tenantScope(schema: Schema, options: TenantScopeOptions = {}): void {
  const required = options.tenantIdRequired ?? true;
  schema.add({
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required,
      ...(required ? {} : { default: null }),
      index: true,
      immutable: true,
    },
  });

  // ── Queries ────────────────────────────────────────────────────────────
  schema.pre(
    [...FILTERED_QUERY_OPS],
    { document: false, query: true },
    function (this: Query<unknown, unknown>) {
      const op = queryOp(this);
      const tenantId = scopedTenantId(this.model.modelName, op);
      if (tenantId === null) return;
      // Overrides any tenantId the caller put in the filter: the context always wins.
      this.where({ tenantId });
      if (op === 'replaceOne' || op === 'findOneAndReplace') {
        const replacement = this.getUpdate();
        if (replacement !== null && typeof replacement === 'object') {
          (replacement as Record<string, unknown>).tenantId = tenantId;
        }
      }
    },
  );

  // estimatedDocumentCount ignores filters, so it would count every tenant's documents.
  schema.pre('estimatedDocumentCount', function (this: Query<unknown, unknown>) {
    if (currentScope()?.kind === 'unscoped') return;
    throw new TenantScopeError(
      `${this.model.modelName}.estimatedDocumentCount() cannot be tenant-scoped; use countDocuments()`,
    );
  });

  // ── Aggregates: tenant $match always runs first ──────────────────────
  schema.pre('aggregate', function (this: Aggregate<unknown>) {
    const tenantId = scopedTenantId(this.model().modelName, 'aggregate');
    if (tenantId === null) return;
    this.pipeline().unshift({ $match: { tenantId } });
  });

  // ── Documents: stamp on create, refuse cross-tenant saves ─────────────
  function stampDocument(this: InstanceType<Model<{ tenantId?: Types.ObjectId }>>): void {
    const modelName = (this.constructor as Model<unknown>).modelName;
    const tenantId = scopedTenantId(modelName, this.isNew ? 'create' : 'save');
    if (tenantId === null) return; // Unscoped: tenantId must be set explicitly (required).
    const current: unknown = this.get('tenantId');
    if (current === undefined || current === null) {
      this.set('tenantId', tenantId);
    } else if (!sameId(current, tenantId)) {
      throw new TenantScopeError(`${modelName} document belongs to a different tenant`);
    }
  }
  schema.pre('validate', stampDocument);
  schema.pre('save', stampDocument);

  // insertMany validates through 'validate' above, except with { lean: true }; stamp raw docs too.
  schema.pre('insertMany', function (this: Model<unknown>, docs: unknown) {
    const tenantId = scopedTenantId(this.modelName, 'insertMany');
    if (tenantId === null) return;
    const list: unknown[] = Array.isArray(docs) ? docs : [docs];
    for (const doc of list) {
      if (doc === null || typeof doc !== 'object') continue;
      const record = doc as Record<string, unknown>;
      if (record.tenantId === undefined || record.tenantId === null) {
        record.tenantId = tenantId;
      } else if (!sameId(record.tenantId, tenantId)) {
        throw new TenantScopeError(
          `${this.modelName}.insertMany(): document for a different tenant`,
        );
      }
    }
  });

  // bulkWrite skips query middleware, so it can't be scoped safely.
  schema.pre('bulkWrite', function (this: Model<unknown>) {
    if (currentScope()?.kind === 'unscoped') return;
    throw new TenantScopeError(
      `${this.modelName}.bulkWrite() is not tenant-scoped; use scoped queries or withoutTenantScope()`,
    );
  });
}

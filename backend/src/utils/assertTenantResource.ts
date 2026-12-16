// Blueprint assertOwnership(), extended for tenants (PRD §5 rule 4).
// Finds a document by _id inside the current tenant (the tenantScope plugin adds tenantId),
// plus an optional extra filter, e.g. { assignedTo: userId } for agents.
// Wrong tenant, not yours, malformed id or missing → always 404 NOT_FOUND, never 403.
import type { HydratedDocument, Model } from 'mongoose';
import { getTenantContext } from '../db/tenantContext.js';
import { AppError } from './AppError.js';

// Strict: mongoose's isValidObjectId() also accepts any 12-character string.
const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

export async function assertTenantResource<T>(
  model: Model<T>,
  id: string,
  extraFilter: Record<string, unknown> = {},
): Promise<HydratedDocument<T>> {
  if (model.schema.pathType('tenantId') !== 'real') {
    throw new Error(`assertTenantResource: ${model.modelName} is not tenant-scoped`);
  }
  if (getTenantContext() === undefined) {
    throw new Error('assertTenantResource must run inside runWithTenant()');
  }
  if (!OBJECT_ID.test(id)) {
    throw new AppError(404, 'NOT_FOUND', 'Resource not found');
  }
  const doc = await model.findOne({ ...extraFilter, _id: id });
  if (doc === null) throw new AppError(404, 'NOT_FOUND', 'Resource not found');
  return doc;
}

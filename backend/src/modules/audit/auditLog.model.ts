// Audit log (PRD §5): admin and platform actions. Append-only: the usual ways to change or
// delete an entry through this model throw. Only jobs/purgeDeleted.ts removes entries.
// Tenant-scoped, but tenantId is optional: platform-level records (e.g. platform owner login)
// have tenantId null and are never visible inside a tenant context.
import { type InferSchemaType, model, Schema, type Types } from 'mongoose';
import { tenantScope } from '../../db/plugins/tenantScope.js';

export const AUDIT_ACTOR_TYPES = ['platform', 'user', 'system'] as const;
export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number];

const auditLogSchema = new Schema(
  {
    actorType: { type: String, enum: AUDIT_ACTOR_TYPES, required: true },
    actorId: { type: Schema.Types.ObjectId, default: null },
    // Dotted verb, e.g. 'tenant.create', 'tenant.suspend', 'platform.login'.
    action: { type: String, required: true, maxlength: 100 },
    target: {
      type: { type: String, default: null, maxlength: 50 },
      id: { type: Schema.Types.ObjectId, default: null },
    },
    // Ids and enums only: no emails, phones or other personal data (PRD §8).
    meta: { type: Schema.Types.Mixed, default: {} },
    ip: { type: String, default: null, maxlength: 64 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, minimize: false },
);

const appendOnly = () => {
  throw new Error('Audit entries are append-only');
};
auditLogSchema.pre(
  [
    'updateOne',
    'updateMany',
    'replaceOne',
    'findOneAndUpdate',
    'findOneAndReplace',
    'findOneAndDelete',
    'deleteOne',
    'deleteMany',
  ],
  appendOnly,
);
auditLogSchema.pre('save', function () {
  if (!this.isNew) appendOnly();
});

auditLogSchema.plugin(tenantScope, { tenantIdRequired: false });
auditLogSchema.index({ tenantId: 1, createdAt: -1 });
auditLogSchema.index({ actorType: 1, createdAt: -1 });

export type AuditLogAttrs = InferSchemaType<typeof auditLogSchema> & {
  tenantId: Types.ObjectId | null;
};
export const AuditLog = model<AuditLogAttrs>('AuditLog', auditLogSchema, 'auditLogs');

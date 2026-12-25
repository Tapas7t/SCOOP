// Password reset tokens (PRD AUTH-6). Tenant-scoped, hashed (SHA-256), single use, 15 minutes
// (security checklist #17). `expires` lets MongoDB's TTL monitor delete them, which can lag by
// a minute or more, so the app also refuses any token past expiresAt (auth.service.ts).
import { type InferSchemaType, model, Schema } from 'mongoose';
import { tenantScope, type WithTenant } from '../../db/plugins/tenantScope.js';

export const PASSWORD_RESET_TTL_MINUTES = 15;

const passwordResetSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    tokenHash: { type: String, required: true, unique: true, select: false },
    expiresAt: { type: Date, required: true, expires: 0 },
  },
  { timestamps: true },
);

passwordResetSchema.plugin(tenantScope);
passwordResetSchema.index({ tenantId: 1, userId: 1 });

export type PasswordResetAttrs = WithTenant<InferSchemaType<typeof passwordResetSchema>>;
export const PasswordReset = model<PasswordResetAttrs>('PasswordReset', passwordResetSchema);

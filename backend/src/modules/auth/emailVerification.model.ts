// Email verification for self-serve signup (PRD AUTH-10). Tenant-scoped, hashed, 24 h, single use.
import { type InferSchemaType, model, Schema } from 'mongoose';
import { tenantScope, type WithTenant } from '../../db/plugins/tenantScope.js';

export const EMAIL_VERIFICATION_TTL_HOURS = 24;

const emailVerificationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    tokenHash: { type: String, required: true, unique: true, select: false },
    expiresAt: { type: Date, required: true, expires: 0 },
  },
  { timestamps: true },
);

emailVerificationSchema.plugin(tenantScope);
emailVerificationSchema.index({ tenantId: 1, userId: 1 });

export type EmailVerificationAttrs = WithTenant<InferSchemaType<typeof emailVerificationSchema>>;
export const EmailVerification = model<EmailVerificationAttrs>(
  'EmailVerification',
  emailVerificationSchema,
);

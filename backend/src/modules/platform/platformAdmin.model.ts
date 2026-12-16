// Platform owner accounts (PRD §2, §5). Separate collection, login route and JWT secret from
// tenant users. NOT tenant-scoped.
import { type HydratedDocument, type InferSchemaType, model, Schema } from 'mongoose';

const PRIVATE_FIELDS = ['passwordHash', 'mfaSecret', 'failedLogins', 'lockUntil', '__v'] as const;

const platformAdminSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
      match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    },
    passwordHash: { type: String, required: true, select: false },
    // TODO(PRD §8): TOTP MFA is required for platform owners before production. Stored encrypted.
    mfaSecret: { type: String, default: null, select: false },
    failedLogins: { type: Number, min: 0, default: 0 },
    lockUntil: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        for (const field of PRIVATE_FIELDS) Reflect.deleteProperty(ret, field);
        return ret;
      },
    },
  },
);

export type PlatformAdminAttrs = InferSchemaType<typeof platformAdminSchema>;
export type PlatformAdminDocument = HydratedDocument<PlatformAdminAttrs>;
export const PlatformAdmin = model('PlatformAdmin', platformAdminSchema, 'platformAdmins');

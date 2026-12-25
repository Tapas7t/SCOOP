// Platform owner accounts (PRD §2, §5). Separate collection, login route and JWT secret from
// tenant users. NOT tenant-scoped.
import { type HydratedDocument, type InferSchemaType, model, Schema } from 'mongoose';

export const PLATFORM_ADMIN_STATUSES = ['active', 'deactivated'] as const;
export type PlatformAdminStatus = (typeof PLATFORM_ADMIN_STATUSES)[number];

const PRIVATE_FIELDS = [
  'passwordHash',
  'mfaSecret',
  'mfaLastStep',
  'failedLogins',
  'lockUntil',
  'status',
  'tokenVersion',
  '__v',
] as const;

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
    // PRD §8: TOTP MFA is required. The base32 secret is sealed with ENCRYPTION_KEY
    // (AES-256-GCM); mfaLastStep refuses a code that was already used (replay).
    mfaSecret: { type: String, default: null, select: false },
    mfaLastStep: { type: Number, default: null, select: false },
    // Both are checked on every platform request (middleware/auth.ts). Accounts made before these
    // fields existed count as active, version 0.
    status: { type: String, enum: PLATFORM_ADMIN_STATUSES, default: 'active' },
    // Part of every access token. Raising it ends all tokens issued so far: on logout, a new
    // authenticator key and deactivation.
    tokenVersion: { type: Number, min: 0, default: 0 },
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

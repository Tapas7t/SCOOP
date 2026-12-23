// User: tenant-scoped. One user belongs to exactly one tenant in v1 (PRD §2), so email and
// phone are each unique platform-wide; login looks either up with withoutTenantScope().
// Email is optional for members an admin creates with a temporary password (TEAM-6).
import { type HydratedDocument, type InferSchemaType, model, Schema, type Types } from 'mongoose';
import { tenantScope } from '../../db/plugins/tenantScope.js';
import { AVAILABILITY, USER_ROLES, USER_STATUSES } from './user.roles.js';

// Fields that must never leave the API (toJSON strips them).
const PRIVATE_FIELDS = ['passwordHash', 'failedLogins', 'lockUntil', 'invitation', '__v'] as const;

export const INVITE_FAILURES = [
  'service_refused',
  'service_busy',
  'message_refused',
  'timeout',
  'unreachable',
  'unknown',
] as const;
export type InviteFailure = (typeof INVITE_FAILURES)[number];

// The latest invitation (AUTH-5), read through auth/invitation.ts. Absent for people who were
// never invited, and for invitations made before this field existed.
const invitationSchema = new Schema(
  {
    /** Which attempt this describes: a slow, replaced attempt can't overwrite a newer result. */
    attemptId: { type: Schema.Types.ObjectId },
    /** When the current link was made and its email handed over. */
    attemptAt: { type: Date },
    expiresAt: { type: Date },
    /** Set only when the email service accepted the message. */
    sentAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    failureReason: { type: String, enum: [...INVITE_FAILURES, null], default: null },
    acceptedAt: { type: Date, default: null },
  },
  { _id: false },
);

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    // E.164 (normalised with the tenant's default country), or null. Unique when set.
    phone: { type: String, default: null, match: /^\+[1-9]\d{6,14}$/ },
    // Unique when set (see the indexes below).
    email: {
      type: String,
      default: null,
      lowercase: true,
      trim: true,
      maxlength: 254,
      match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    },
    // False only for a business owner who signed up and hasn't opened the link yet (AUTH-10).
    emailVerified: { type: Boolean, default: true },
    // Set when an admin creates the user with a temporary password (TEAM-6): they must choose
    // their own before anything else.
    mustChangePassword: { type: Boolean, default: false },
    // Not required: invited users have no password yet, Google users may never have one.
    passwordHash: { type: String, select: false },
    role: { type: String, enum: USER_ROLES, required: true },
    status: { type: String, enum: USER_STATUSES, default: 'invited', required: true },
    availability: { type: String, enum: AVAILABILITY, default: 'available', required: true },
    // Per-agent open-lead cap override; null = use the business default (PRD DIST-2).
    leadCap: { type: Number, min: 0, default: null },
    // Email the user may turn off in their profile (PRD FUP-3, FUP-4).
    emailPrefs: {
      followUpReminders: { type: Boolean, default: true },
      dailyDigest: { type: Boolean, default: true },
    },
    invitation: { type: invitationSchema, select: false },
    failedLogins: { type: Number, min: 0, default: 0 },
    lockUntil: { type: Date, default: null },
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

userSchema.plugin(tenantScope);

// Every compound index starts with tenantId (PRD §5 rule 3).
userSchema.index({ tenantId: 1, role: 1, status: 1 });
// Platform-wide uniqueness, for login by email or phone. Partial, so any number of users can
// have no email or no phone. (Older databases have a plain unique email_1 index:
// `npm run db:migrate-user-indexes` replaces it.)
userSchema.index(
  { email: 1 },
  { unique: true, name: 'email_unique', partialFilterExpression: { email: { $type: 'string' } } },
);
userSchema.index(
  { phone: 1 },
  { unique: true, name: 'phone_unique', partialFilterExpression: { phone: { $type: 'string' } } },
);

// tenantId is added by the tenantScope plugin, so it isn't in the inferred type.
export type UserAttrs = InferSchemaType<typeof userSchema> & { tenantId: Types.ObjectId };
export type UserDocument = HydratedDocument<UserAttrs>;
export const User = model<UserAttrs>('User', userSchema);

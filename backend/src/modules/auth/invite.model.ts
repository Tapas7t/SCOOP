// Invites (PRD AUTH-5). Tenant-scoped. The invited user already exists with status 'invited';
// accepting the invite sets their name and password and activates them. Single use, 72 h.
import { type InferSchemaType, model, Schema } from 'mongoose';
import { tenantScope, type WithTenant } from '../../db/plugins/tenantScope.js';
import { USER_ROLES } from '../users/user.roles.js';

export const INVITE_TTL_HOURS = 72;

const inviteSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    role: { type: String, enum: USER_ROLES, required: true },
    // null when the platform owner created the invite (first admin of a business).
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    tokenHash: { type: String, required: true, unique: true, select: false },
    expiresAt: { type: Date, required: true, expires: 0 },
  },
  { timestamps: true },
);

inviteSchema.plugin(tenantScope);
inviteSchema.index({ tenantId: 1, userId: 1 });

export type InviteAttrs = WithTenant<InferSchemaType<typeof inviteSchema>>;
export const Invite = model<InviteAttrs>('Invite', inviteSchema);

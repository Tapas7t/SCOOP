// Refresh-token sessions (PRD AUTH-3, AUTH-8). Tenant-scoped.
// Only SHA-256 hashes of refresh tokens are stored. previousTokenHashes keeps the last rotated
// hashes so a replayed old token is recognised as reuse (then all the user's sessions are revoked).
// graceTokens keeps the few hashes rotated away in the last REFRESH_GRACE_MS: a browser that sent
// one of them (two tabs refreshing at once, or a refresh whose response never arrived) gets a
// fresh token instead of having every session revoked.
import { type HydratedDocument, type InferSchemaType, model, Schema } from 'mongoose';
import { tenantScope, type WithTenant } from '../../db/plugins/tenantScope.js';

export const MAX_PREVIOUS_TOKEN_HASHES = 20;
/** How long a just-rotated refresh token may still be presented without counting as theft. */
export const REFRESH_GRACE_MS = 30_000;
/** At most this many recently rotated hashes are honoured at once. */
export const MAX_GRACE_TOKENS = 5;

const sessionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    refreshTokenHash: { type: String, required: true, unique: true, select: false },
    previousTokenHashes: { type: [String], default: [], select: false },
    graceTokens: {
      type: [
        new Schema(
          { hash: { type: String, required: true }, until: { type: Date, required: true } },
          { _id: false },
        ),
      ],
      default: [],
      select: false,
    },
    userAgent: { type: String, default: null, maxlength: 256 },
    ip: { type: String, default: null, maxlength: 64 },
    lastUsedAt: { type: Date, default: Date.now },
    // TTL index: MongoDB removes the document after this time (within ~60 s).
    expiresAt: { type: Date, required: true, expires: 0 },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        for (const field of ['refreshTokenHash', 'previousTokenHashes', 'graceTokens', '__v']) {
          Reflect.deleteProperty(ret, field);
        }
        return ret;
      },
    },
  },
);

sessionSchema.plugin(tenantScope);
sessionSchema.index({ tenantId: 1, userId: 1 });
sessionSchema.index({ previousTokenHashes: 1 });
sessionSchema.index({ 'graceTokens.hash': 1 });

export type SessionAttrs = WithTenant<InferSchemaType<typeof sessionSchema>>;
export type SessionDocument = HydratedDocument<SessionAttrs>;
export const Session = model<SessionAttrs>('Session', sessionSchema);

// Activity (PRD §5, ACT-1): the lead's immutable timeline. Append-only: updates are refused.
// Two deliberate exceptions go through the raw collection in leads.service, never this model:
// erasing a lead's personal data, and editing or deleting the text of a note (payload.note).
// Both keep the entry itself, and note changes are marked in the payload and audited.
import { type HydratedDocument, type InferSchemaType, model, Schema } from 'mongoose';
import { tenantScope, type WithTenant } from '../../db/plugins/tenantScope.js';

export const ACTIVITY_TYPES = [
  'created',
  'imported',
  'assigned',
  'reassigned',
  'unassigned',
  'status_changed',
  'call',
  'whatsapp',
  'note',
  'follow_up_set',
  'follow_up_done',
  'flagged',
  'edited',
  'deleted',
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

const activitySchema = new Schema(
  {
    leadId: { type: Schema.Types.ObjectId, ref: 'Lead', required: true },
    // null = the system (rules, imports).
    actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    type: { type: String, enum: ACTIVITY_TYPES, required: true },
    // Type-specific details: { from, to } for status changes, { outcome, note } for calls, ...
    payload: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: { createdAt: true, updatedAt: false }, minimize: false },
);

activitySchema.plugin(tenantScope);
activitySchema.index({ tenantId: 1, leadId: 1, createdAt: -1 });
// "Recent activity" on the Agent page.
activitySchema.index({ tenantId: 1, actorId: 1, createdAt: -1 });
// Reports and the "reached Qualified" filter: a business's status changes by type and date.
activitySchema.index({ tenantId: 1, type: 1, createdAt: -1 });

const UPDATE_OPS = [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
] as const;
activitySchema.pre([...UPDATE_OPS], { document: false, query: true }, function () {
  throw new Error('Activities are append-only');
});
activitySchema.pre('save', function () {
  if (!this.isNew) throw new Error('Activities are append-only');
});

export type ActivityAttrs = WithTenant<InferSchemaType<typeof activitySchema>>;
export type ActivityDocument = HydratedDocument<ActivityAttrs>;
export const Activity = model<ActivityAttrs>('Activity', activitySchema);

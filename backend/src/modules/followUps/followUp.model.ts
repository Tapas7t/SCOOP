// Follow-ups (PRD §4.6, §5 `followUps`). One pending follow-up per lead, enforced by a partial
// unique index; lead.nextFollowUpAt mirrors the pending one's dueAt.
import { type HydratedDocument, type InferSchemaType, model, Schema } from 'mongoose';
import { tenantScope, type WithTenant } from '../../db/plugins/tenantScope.js';

export const FOLLOW_UP_STATUSES = ['pending', 'done', 'cancelled'] as const;
export type FollowUpStatus = (typeof FOLLOW_UP_STATUSES)[number];

const followUpSchema = new Schema(
  {
    leadId: { type: Schema.Types.ObjectId, ref: 'Lead', required: true },
    // The agent who owns it: the lead's assignee (moves with the lead on reassignment).
    agentId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    dueAt: { type: Date, required: true },
    note: { type: String, default: null, maxlength: 2000 },
    status: { type: String, enum: FOLLOW_UP_STATUSES, default: 'pending', required: true },
    // Set once the in-app "due" notification went out (FUP-3), so it is sent only once.
    remindedAt: { type: Date, default: null },
    // Set once the 15-minutes-before email went out (FUP-3); cleared when rescheduled.
    emailRemindedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

followUpSchema.plugin(tenantScope);
followUpSchema.index({ tenantId: 1, agentId: 1, status: 1, dueAt: 1 });
followUpSchema.index(
  { tenantId: 1, leadId: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } },
);
// Reminder scan across tenants: pending, due, not yet reminded.
followUpSchema.index({ status: 1, remindedAt: 1, dueAt: 1 });
followUpSchema.index({ status: 1, emailRemindedAt: 1, dueAt: 1 });

export type FollowUpAttrs = WithTenant<InferSchemaType<typeof followUpSchema>>;
export type FollowUpDocument = HydratedDocument<FollowUpAttrs>;
export const FollowUp = model<FollowUpAttrs>('FollowUp', followUpSchema);

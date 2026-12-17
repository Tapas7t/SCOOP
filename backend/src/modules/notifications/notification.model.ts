// In-app notifications (PRD §5 `notifications`, FUP-3, DIST-5). Kept 90 days.
import { type HydratedDocument, type InferSchemaType, model, Schema } from 'mongoose';
import { tenantScope, type WithTenant } from '../../db/plugins/tenantScope.js';

export const NOTIFICATION_TYPES = [
  'follow_up_due',
  'no_eligible_agent',
  'import_finished',
  'lead_overdue',
  'lead_stale',
  'lead_assigned',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

const NINETY_DAYS_S = 90 * 24 * 3600;

const notificationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    title: { type: String, required: true, maxlength: 200 },
    body: { type: String, default: null, maxlength: 500 },
    leadId: { type: Schema.Types.ObjectId, ref: 'Lead', default: null },
    importId: { type: Schema.Types.ObjectId, ref: 'Import', default: null },
    followUpId: { type: Schema.Types.ObjectId, ref: 'FollowUp', default: null },
    readAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

notificationSchema.plugin(tenantScope);
notificationSchema.index({ tenantId: 1, userId: 1, createdAt: -1 });
notificationSchema.index({ tenantId: 1, userId: 1, readAt: 1 });
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: NINETY_DAYS_S });

export type NotificationAttrs = WithTenant<InferSchemaType<typeof notificationSchema>>;
export type NotificationDocument = HydratedDocument<NotificationAttrs>;
export const Notification = model<NotificationAttrs>('Notification', notificationSchema);

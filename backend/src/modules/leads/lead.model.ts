// Lead (PRD §5). Tenant-scoped. Soft-deleted leads keep isDeleted = true and are excluded from
// every query in leads.service. Denormalised fields (firstContactAt, lastActivityAt,
// nextFollowUpAt, flags) are written by the same service call that records the activity.
import { type HydratedDocument, type InferSchemaType, model, Schema } from 'mongoose';
import { tenantScope, type WithTenant } from '../../db/plugins/tenantScope.js';
import { LEAD_STATUSES } from './lead.rules.js';

const leadSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    phoneE164: { type: String, default: null, match: /^\+[1-9]\d{6,14}$/ },
    email: { type: String, default: null, lowercase: true, trim: true, maxlength: 254 },
    city: { type: String, default: null, trim: true, maxlength: 100 },
    source: { type: String, default: null, trim: true, maxlength: 60 },
    // Extra columns from imports or forms, shown as-is (plain text).
    extra: { type: Map, of: String, default: () => new Map<string, string>() },

    status: { type: String, enum: LEAD_STATUSES, default: 'new', required: true },
    lostReason: { type: String, default: null, maxlength: 60 },
    // Deal value in paise (integer), so money never goes through floating point.
    wonValue: {
      type: Number,
      default: null,
      min: 0,
      validate: { validator: (v: number | null) => v === null || Number.isInteger(v) },
    },

    assignedTo: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    assignedAt: { type: Date, default: null },
    firstContactAt: { type: Date, default: null },
    lastActivityAt: { type: Date, default: null },
    nextFollowUpAt: { type: Date, default: null },
    // When the lead was last marked Won or Lost; cleared when it is reopened.
    closedAt: { type: Date, default: null },
    flags: {
      overdue: { type: Boolean, default: false },
      stale: { type: Boolean, default: false },
      // When each flag was raised by the rules job (PRD SLA-1..3); null when not flagged.
      overdueAt: { type: Date, default: null },
      staleAt: { type: Date, default: null },
      // Left without an agent (e.g. their agent was deactivated); an admin should assign it.
      needsAssignment: { type: Boolean, default: false },
    },
    doNotCall: { type: Boolean, default: false },
    // The newest note on the lead (a plain note, or one added with a call or status change), so
    // admins see what agents wrote in the Leads list. Trimmed preview; the full note is in history.
    lastNote: {
      type: new Schema(
        {
          text: { type: String, required: true, maxlength: 160 },
          by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
          at: { type: Date, required: true },
        },
        { _id: false },
      ),
      default: null,
    },

    importId: { type: Schema.Types.ObjectId, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    isDeleted: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

leadSchema.plugin(tenantScope);

// Every compound index starts with tenantId (PRD §5 rule 3).
leadSchema.index({ tenantId: 1, phoneE164: 1 });
leadSchema.index({ tenantId: 1, email: 1 });
leadSchema.index({ tenantId: 1, assignedTo: 1, status: 1 });
leadSchema.index({ tenantId: 1, nextFollowUpAt: 1 });
leadSchema.index({ tenantId: 1, isDeleted: 1, createdAt: -1 });
leadSchema.index({ tenantId: 1, closedAt: -1 });
// Rules job: open, assigned leads per business, and the flagged ones.
leadSchema.index({ tenantId: 1, isDeleted: 1, status: 1, assignedTo: 1 });
leadSchema.index({ tenantId: 1, 'flags.overdue': 1, 'flags.stale': 1 });
// "Recent notes" quick view and its sort.
leadSchema.index({ tenantId: 1, 'lastNote.at': -1 });

export type LeadAttrs = WithTenant<InferSchemaType<typeof leadSchema>>;
export type LeadDocument = HydratedDocument<LeadAttrs>;
export const Lead = model<LeadAttrs>('Lead', leadSchema);

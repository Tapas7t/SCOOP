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
    // Attribution (who did the work), kept when the lead changes hands; assignedTo is only who
    // owns it now. Who made the first contact (logged a call or message, or set Contacted):
    // the real person, admins included (the audit record).
    firstContactBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    // Whose lead it was at that first contact (null: nobody's). Agent reports credit this, so an
    // admin's call on an agent's lead counts for that agent. No default on purpose: leads first
    // contacted before this existed have none, and reports fall back to assignedTo.
    firstContactOwner: { type: Schema.Types.ObjectId, ref: 'User' },
    // Response time, recorded once with the first contact so it never changes later (a
    // reassignment overwrites assignedAt; a settings change moves working hours). None of these
    // has a default: leads first contacted before they existed have none ("not recorded").
    //   firstContactAssignedAt: the start of the assignment in force at the first contact
    //     (null: nobody owned the lead then).
    //   firstContactResponseMs: WORKING milliseconds from that assignment to the first contact,
    //     with the business's working hours and time zone at that moment.
    //   firstContactSlaDueAt / firstContactSlaMet: that assignment's first-contact SLA (null:
    //     no SLA applied: unassigned, do-not-call, or the lead was no longer New).
    firstContactAssignedAt: { type: Date },
    firstContactResponseMs: { type: Number, min: 0 },
    firstContactSlaDueAt: { type: Date },
    firstContactSlaMet: { type: Boolean },
    // When the lead first reached Qualified; never cleared (reports' "reached Qualified" stage).
    // Absent on leads qualified before it existed: reports then fall back to their history.
    reachedQualifiedAt: { type: Date },
    lastActivityAt: { type: Date, default: null },
    nextFollowUpAt: { type: Date, default: null },
    // When the lead was last marked Won or Lost; cleared when it is reopened.
    closedAt: { type: Date, default: null },
    // Who marked it Won / Lost, and whose lead it was then (the agent credited with the result,
    // also when an admin recorded it). Set and cleared with closedAt. No default on purpose:
    // leads closed before these existed have neither, and reports fall back to assignedTo.
    closedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    closedOwner: { type: Schema.Types.ObjectId, ref: 'User' },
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
// The database's duplicate guard, behind the service's own check (which gives the friendly 409):
// one live lead per phone number, and one per email, in each business. Partial, so deleted and
// erased leads and leads without that value never collide, and two businesses never do.
// Existing data: `npm run db:migrate-lead-indexes` reports duplicates before building these.
export const LIVE_PHONE_INDEX = 'live_phone_unique';
export const LIVE_EMAIL_INDEX = 'live_email_unique';
leadSchema.index(
  { tenantId: 1, phoneE164: 1 },
  {
    unique: true,
    name: LIVE_PHONE_INDEX,
    partialFilterExpression: { isDeleted: false, phoneE164: { $gt: '' } },
  },
);
leadSchema.index(
  { tenantId: 1, email: 1 },
  {
    unique: true,
    name: LIVE_EMAIL_INDEX,
    partialFilterExpression: { isDeleted: false, email: { $gt: '' } },
  },
);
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

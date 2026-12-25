// Tenant (a business). Platform-level: NOT tenant-scoped (PRD §5 collections table).
import { type HydratedDocument, type InferSchemaType, model, Schema } from 'mongoose';
import { INDUSTRIES } from './industries.js';

// pending: signed up, waiting for the platform owner (or for email verification); rejected: the
// owner said no. Neither can log in (PRD AUTH-10).
export const TENANT_STATUSES = ['pending', 'active', 'suspended', 'rejected', 'deleted'] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

// PRD SET-2 defaults.
export const DEFAULT_LOST_REASONS = [
  'Price',
  'No response',
  'Wrong number',
  'Not interested',
  'Chose competitor',
  'Other',
];

// PRD SLA-4 defaults: Monday to Saturday (0 = Sunday), 09:30–18:30 in the business's time zone.
export const DEFAULT_WORKING_DAYS = [1, 2, 3, 4, 5, 6];
export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const tenantSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 60,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    },
    status: { type: String, enum: TENANT_STATUSES, default: 'active', required: true },
    // Set when an admin deletes the business (SET-4); the purge job removes it 30 days later.
    deletedAt: { type: Date, default: null },
    timezone: {
      type: String,
      default: 'Asia/Kolkata',
      validate: { validator: isTimeZone, message: 'timezone must be an IANA time zone' },
    },
    country: { type: String, default: 'IN', match: /^[A-Z]{2}$/ },
    currency: { type: String, default: 'INR', match: /^[A-Z]{3}$/ },
    // Chosen at signup; sets the presets below (PRD SET-5).
    industry: { type: String, enum: INDUSTRIES, default: 'other' },

    // Self-serve signup (PRD AUTH-10). Absent for businesses the platform owner created.
    signup: {
      type: new Schema(
        {
          ownerUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
          emailVerifiedAt: { type: Date, default: null },
          decidedAt: { type: Date, default: null },
          rejectionReason: { type: String, default: null, maxlength: 500 },
        },
        { _id: false },
      ),
      default: null,
    },

    // Settings stub (PRD §4.10). Filled out in the settings / distribution / SLA steps.
    settings: {
      leadSources: { type: [String], default: [] },
      lostReasons: { type: [String], default: () => [...DEFAULT_LOST_REASONS] },
      // The amount recorded when a lead is Won (PRD SET-6). Off: Won asks for no amount and
      // the dashboard, reports and exports hide amounts.
      dealValue: {
        enabled: { type: Boolean, default: true },
        label: { type: String, trim: true, maxlength: 40, default: 'Deal value' },
      },
      // Default open-lead cap per agent; null = no cap. User.leadCap overrides it (PRD DIST-2).
      openLeadCap: { type: Number, min: 0, default: null },
      // Response-time rules (PRD SLA-1..SLA-5).
      firstContactHours: { type: Number, min: 1, max: 72, default: 4 },
      staleDays: { type: Number, min: 1, max: 90, default: 7 },
      autoReassign: {
        enabled: { type: Boolean, default: false },
        // Further working hours a flagged, untouched lead waits before it moves.
        afterHours: { type: Number, min: 1, max: 72, default: 4 },
      },
      workingHours: {
        days: { type: [Number], default: () => [...DEFAULT_WORKING_DAYS] },
        start: { type: String, default: '09:30', match: HHMM },
        end: { type: String, default: '18:30', match: HHMM },
      },
    },

    // Public demo business (zero-cost deployment, C8). Set only by `npm run db:seed-demo`, never
    // through the API. Demo accounts can't invite, change credentials or delete the business,
    // the leads and imports are capped, and the data is reset nightly (modules/demo).
    demo: { type: Boolean, default: false },
    // When the nightly demo reset last claimed this business (one reset at a time, ~daily).
    demoResetAt: { type: Date, default: null },

    // Job bookkeeping. rulesLockedUntil: one rules run per business at a time, even across
    // servers (SLA-5). digestSentFor: the local date ("YYYY-MM-DD") of the last daily digest.
    rulesLockedUntil: { type: Date, default: null },
    digestSentFor: { type: String, default: null },

    // Round-robin pointer (PRD DIST-1): the agent who got the last auto-assigned lead.
    // The next rotation starts after them, so it continues across imports and requests.
    rrPointer: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    // Bumped first by every round-robin run, inside its transaction. Two runs for the same
    // business then write-conflict and the second starts again after the first commits, so it
    // sees the new pointer and open-lead counts (no shared positions, no cap overshoot).
    rrRevision: { type: Number, default: 0 },

    // Usage counters: counted from day one, never charged in v1 (PRD §1).
    usage: {
      agents: { type: Number, min: 0, default: 0 },
      leads: { type: Number, min: 0, default: 0 },
      lastActiveAt: { type: Date, default: null },
    },
  },
  { timestamps: true },
);

tenantSchema.index({ status: 1, deletedAt: 1 });

export type TenantAttrs = InferSchemaType<typeof tenantSchema>;
export type TenantDocument = HydratedDocument<TenantAttrs>;
export const Tenant = model('Tenant', tenantSchema);

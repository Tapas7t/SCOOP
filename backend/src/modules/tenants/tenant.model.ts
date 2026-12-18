// Tenant (a business). Platform-level: NOT tenant-scoped (PRD §5 collections table).
import { type HydratedDocument, type InferSchemaType, model, Schema } from 'mongoose';

export const TENANT_STATUSES = ['active', 'suspended', 'deleted'] as const;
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

    // Settings stub (PRD §4.10). Filled out in the settings / distribution / SLA steps.
    settings: {
      leadSources: { type: [String], default: [] },
      lostReasons: { type: [String], default: () => [...DEFAULT_LOST_REASONS] },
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

    // Job bookkeeping. rulesLockedUntil: one rules run per business at a time, even across
    // servers (SLA-5). digestSentFor: the local date ("YYYY-MM-DD") of the last daily digest.
    rulesLockedUntil: { type: Date, default: null },
    digestSentFor: { type: String, default: null },

    // Round-robin pointer (PRD DIST-1): the agent who got the last auto-assigned lead.
    // The next rotation starts after them, so it continues across imports and requests.
    rrPointer: { type: Schema.Types.ObjectId, ref: 'User', default: null },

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

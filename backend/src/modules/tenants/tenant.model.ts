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
      // null = no cap (PRD DIST-2)
      openLeadCap: { type: Number, min: 0, default: null },
      firstContactHours: { type: Number, min: 1, default: 4 },
      staleDays: { type: Number, min: 1, default: 7 },
      autoReassign: { type: Boolean, default: false },
    },

    // Usage counters: counted from day one, never charged in v1 (PRD §1).
    usage: {
      agents: { type: Number, min: 0, default: 0 },
      leads: { type: Number, min: 0, default: 0 },
      lastActiveAt: { type: Date, default: null },
    },
  },
  { timestamps: true },
);

tenantSchema.index({ status: 1 });

export type TenantAttrs = InferSchemaType<typeof tenantSchema>;
export type TenantDocument = HydratedDocument<TenantAttrs>;
export const Tenant = model('Tenant', tenantSchema);

// The response-time rule settings of a business (PRD SLA-1..SLA-4, SET-3), with defaults.
import { HHMM, Tenant } from '../tenants/tenant.model.js';
import type { WorkingHours } from '../../utils/workingHours.js';

export interface RuleSettings {
  firstContactHours: number;
  staleDays: number;
  autoReassign: { enabled: boolean; afterHours: number };
  workingHours: WorkingHours;
}

export const DEFAULT_RULES: RuleSettings = {
  firstContactHours: 4,
  staleDays: 7,
  autoReassign: { enabled: false, afterHours: 4 },
  workingHours: { days: [1, 2, 3, 4, 5, 6], start: '09:30', end: '18:30' },
};

interface StoredSettings {
  firstContactHours?: number | null;
  staleDays?: number | null;
  autoReassign?: unknown;
  workingHours?: { days?: number[] | null; start?: string | null; end?: string | null } | null;
}

export function rulesOf(settings: StoredSettings | null | undefined): RuleSettings {
  const auto = settings?.autoReassign;
  // Businesses created before Phase 2 stored autoReassign as a plain boolean.
  const autoObj =
    typeof auto === 'object' && auto !== null
      ? (auto as { enabled?: boolean | null; afterHours?: number | null })
      : { enabled: auto === true };
  const wh = settings?.workingHours;
  const days = wh?.days?.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  return {
    firstContactHours: settings?.firstContactHours ?? DEFAULT_RULES.firstContactHours,
    staleDays: settings?.staleDays ?? DEFAULT_RULES.staleDays,
    autoReassign: {
      enabled: autoObj.enabled ?? false,
      afterHours: autoObj.afterHours ?? DEFAULT_RULES.autoReassign.afterHours,
    },
    workingHours: {
      days: days && days.length > 0 ? [...new Set(days)].sort() : DEFAULT_RULES.workingHours.days,
      start: wh?.start && HHMM.test(wh.start) ? wh.start : DEFAULT_RULES.workingHours.start,
      end: wh?.end && HHMM.test(wh.end) ? wh.end : DEFAULT_RULES.workingHours.end,
    },
  };
}

/**
 * One-off upgrade, safe to run on every start: turns the old boolean autoReassign into
 * { enabled, afterHours } and fills in missing working hours.
 */
export async function migrateRuleSettings(): Promise<number> {
  let legacy = 0;
  for (const enabled of [true, false]) {
    // Raw collection: Mongoose would cast the old boolean to the new shape and miss it.
    const result = await Tenant.collection.updateMany(
      { 'settings.autoReassign': enabled },
      {
        $set: {
          'settings.autoReassign': {
            enabled,
            afterHours: DEFAULT_RULES.autoReassign.afterHours,
          },
        },
      },
    );
    legacy += result.modifiedCount;
  }
  const hours = await Tenant.updateMany(
    { 'settings.workingHours': { $exists: false } },
    { $set: { 'settings.workingHours': DEFAULT_RULES.workingHours } },
  );
  return legacy + hours.modifiedCount;
}

export interface DealValueSettings {
  enabled: boolean;
  label: string;
}

/** SET-6, with defaults for businesses created before it existed (on, "Deal value"). */
export function dealValueOf(tenant: {
  settings?: { dealValue?: { enabled?: boolean | null; label?: string | null } | null } | null;
}): DealValueSettings {
  const stored = tenant.settings?.dealValue;
  return {
    enabled: stored?.enabled ?? true,
    label: stored?.label?.trim() ? stored.label.trim() : 'Deal value',
  };
}

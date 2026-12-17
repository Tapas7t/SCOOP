// Date-range presets for the dashboard. Dates are calendar days ("YYYY-MM-DD"); the server reads
// them in the business time zone.

export type Preset = '7d' | '30d' | 'month' | '90d';

export const PRESETS: { id: Preset; label: string }[] = [
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'month', label: 'This month' },
  { id: '90d', label: 'Last 90 days' },
];

const pad = (n: number) => String(n).padStart(2, '0');

export function dateKey(date: Date): string {
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function presetRange(preset: Preset, today = new Date()): { from: string; to: string } {
  const to = dateKey(today);
  const from = new Date(today);
  if (preset === 'month') from.setDate(1);
  else from.setDate(from.getDate() - ({ '7d': 6, '30d': 29, '90d': 89 } as const)[preset]);
  return { from: dateKey(from), to };
}

export function matchPreset(
  range: { from: string; to: string },
  today = new Date(),
): Preset | null {
  return (
    PRESETS.find((p) => {
      const r = presetRange(p.id, today);
      return r.from === range.from && r.to === range.to;
    })?.id ?? null
  );
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const isDateKey = (v: string | null): v is string => v !== null && DATE.test(v);

export function formatRange(range: { from: string; to: string }): string {
  const fmt = (key: string) =>
    new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(
      new Date(`${key}T00:00:00`),
    );
  return range.from === range.to ? fmt(range.from) : `${fmt(range.from)} – ${fmt(range.to)}`;
}

/** "1 Dec – 17 Dec 2026" (year shown once when both ends share it). */
export function formatRangeShort(range: { from: string; to: string }): string {
  const d = (key: string) => new Date(`${key}T00:00:00`);
  const sameYear = range.from.slice(0, 4) === range.to.slice(0, 4);
  const short = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' });
  const long = new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  if (range.from === range.to) return long.format(d(range.from));
  return `${(sameYear ? short : long).format(d(range.from))} – ${long.format(d(range.to))}`;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export const MAX_RANGE_DAYS = 366;

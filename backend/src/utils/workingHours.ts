// Working-time maths for the response-time rules (PRD SLA-1, SLA-4). Hours only count inside the
// business's working window (e.g. Mon–Sat 09:30–18:30) in its own time zone: a lead assigned at
// 17:30 on a Saturday with 4 working hours to go is due at 12:30 on Monday.
import { addDays, dateKeyIn, startOfDayIn } from './timezone.js';

export interface WorkingHours {
  /** Days of the week that count, 0 = Sunday … 6 = Saturday. */
  days: number[];
  /** "HH:MM", local time. */
  start: string;
  /** "HH:MM", local time, after start. */
  end: string;
}

const HOUR_MS = 3_600_000;
/** Look at most this many days ahead (a year), so bad settings can't loop forever. */
const MAX_DAYS = 370;

function minutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

function weekday(dateKey: string): number {
  return new Date(`${dateKey}T00:00:00.000Z`).getUTCDay();
}

/** The working window of a local calendar day as UTC instants, or null on a day off. */
function windowOf(dateKey: string, hours: WorkingHours, timeZone: string) {
  if (!hours.days.includes(weekday(dateKey))) return null;
  const midnight = startOfDayIn(timeZone, dateKey).getTime();
  const open = midnight + minutes(hours.start) * 60_000;
  const close = midnight + minutes(hours.end) * 60_000;
  return close > open ? { open, close } : null;
}

function usable(hours: WorkingHours): boolean {
  return hours.days.length > 0 && minutes(hours.end) > minutes(hours.start);
}

/** The instant when `hours` working hours have passed after `from`. */
export function addWorkingHours(
  from: Date,
  hours: number,
  working: WorkingHours,
  timeZone: string,
): Date {
  // No usable window: count plain clock time rather than never firing.
  if (!usable(working)) return new Date(from.getTime() + hours * HOUR_MS);
  let remaining = hours * HOUR_MS;
  let key = dateKeyIn(timeZone, from);
  for (let i = 0; i < MAX_DAYS; i += 1, key = addDays(key, 1)) {
    const window = windowOf(key, working, timeZone);
    if (!window) continue;
    const begin = Math.max(window.open, from.getTime());
    if (begin >= window.close) continue;
    const available = window.close - begin;
    if (remaining <= available) return new Date(begin + remaining);
    remaining -= available;
  }
  return new Date(from.getTime() + hours * HOUR_MS);
}

/** Working milliseconds between `from` and `to` (0 if `to` is not after `from`). */
export function workingMsBetween(
  from: Date,
  to: Date,
  working: WorkingHours,
  timeZone: string,
): number {
  if (to <= from) return 0;
  if (!usable(working)) return to.getTime() - from.getTime();
  let total = 0;
  let key = dateKeyIn(timeZone, from);
  const lastKey = dateKeyIn(timeZone, to);
  for (let i = 0; i < MAX_DAYS; i += 1, key = addDays(key, 1)) {
    const window = windowOf(key, working, timeZone);
    if (window) {
      const begin = Math.max(window.open, from.getTime());
      const end = Math.min(window.close, to.getTime());
      if (end > begin) total += end - begin;
    }
    if (key === lastKey) break;
  }
  return total;
}

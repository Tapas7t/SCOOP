// Small time-zone helpers built on Intl (no extra dependency).

/** Minutes the zone is ahead of UTC at `at` (e.g. 330 for Asia/Kolkata). */
export function zoneOffsetMinutes(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
}

/** The last millisecond of `at`'s calendar day in the zone, as a UTC instant. */
export function endOfDayIn(timeZone: string, at: Date = new Date()): Date {
  const offsetMs = zoneOffsetMinutes(timeZone, at) * 60_000;
  const local = new Date(at.getTime() + offsetMs);
  const endLocal = Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate(),
    23,
    59,
    59,
    999,
  );
  return new Date(endLocal - offsetMs);
}

/** "YYYY-MM-DD" for `at` in the zone. */
export function dateKeyIn(timeZone: string, at: Date = new Date()): string {
  const local = new Date(at.getTime() + zoneOffsetMinutes(timeZone, at) * 60_000);
  return local.toISOString().slice(0, 10);
}

/** The first millisecond of the calendar day `dateKey` ("YYYY-MM-DD") in the zone. */
export function startOfDayIn(timeZone: string, dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  const midnightUtc = Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  // The offset can differ across a DST change, so correct once with the offset at the guess.
  let start = midnightUtc - zoneOffsetMinutes(timeZone, new Date(midnightUtc)) * 60_000;
  start = midnightUtc - zoneOffsetMinutes(timeZone, new Date(start)) * 60_000;
  return new Date(start);
}

/** `dateKey` moved by `days` calendar days. */
export function addDays(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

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

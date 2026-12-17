import { describe, expect, it } from 'vitest';
import { addDays, dateKeyIn, endOfDayIn, startOfDayIn, zoneOffsetMinutes } from './timezone.js';

describe('timezone helpers', () => {
  it('knows the India offset and its end of day', () => {
    const at = new Date('2026-12-17T20:00:00.000Z'); // 01:30 on the 18th in India
    expect(zoneOffsetMinutes('Asia/Kolkata', at)).toBe(330);
    expect(endOfDayIn('Asia/Kolkata', at).toISOString()).toBe('2026-12-18T18:29:59.999Z');
    expect(endOfDayIn('UTC', at).toISOString()).toBe('2026-12-17T23:59:59.999Z');
  });
});

describe('day bounds', () => {
  it('finds a Kolkata day start and the local date key', () => {
    expect(startOfDayIn('Asia/Kolkata', '2026-12-17').toISOString()).toBe(
      '2026-12-16T18:30:00.000Z',
    );
    expect(dateKeyIn('Asia/Kolkata', new Date('2026-12-16T19:00:00.000Z'))).toBe('2026-12-17');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('handles a DST change (New York, spring forward)', () => {
    expect(startOfDayIn('America/New_York', '2026-03-09').toISOString()).toBe(
      '2026-03-09T04:00:00.000Z',
    );
  });
});

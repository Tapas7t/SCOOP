import { describe, expect, it } from 'vitest';
import { endOfDayIn, zoneOffsetMinutes } from './timezone.js';

describe('timezone helpers', () => {
  it('knows the India offset and its end of day', () => {
    const at = new Date('2026-12-17T20:00:00.000Z'); // 01:30 on the 18th in India
    expect(zoneOffsetMinutes('Asia/Kolkata', at)).toBe(330);
    expect(endOfDayIn('Asia/Kolkata', at).toISOString()).toBe('2026-12-18T18:29:59.999Z');
    expect(endOfDayIn('UTC', at).toISOString()).toBe('2026-12-17T23:59:59.999Z');
  });
});

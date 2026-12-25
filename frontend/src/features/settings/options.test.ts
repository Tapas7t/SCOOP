import { describe, expect, it } from 'vitest';
import { timeZoneOptions } from './options';

describe('timeZoneOptions', () => {
  it('lists each zone once, under its current name', () => {
    const zones = timeZoneOptions('Asia/Kolkata');
    expect(zones).toContain('Asia/Kolkata');
    expect(zones).not.toContain('Asia/Calcutta');
    expect(new Set(zones).size).toBe(zones.length);
  });

  it('keeps a saved former name selectable, without listing the zone twice', () => {
    const zones = timeZoneOptions('Asia/Calcutta');
    expect(zones).toContain('Asia/Calcutta');
    expect(zones).not.toContain('Asia/Kolkata');
  });

  it('keeps a saved zone the browser does not list', () => {
    expect(timeZoneOptions('UTC')).toContain('UTC');
  });
});

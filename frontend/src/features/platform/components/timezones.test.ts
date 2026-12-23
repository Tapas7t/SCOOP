import { describe, expect, it } from 'vitest';
import { COUNTRY_OPTIONS, currenciesOf, currencyLabel } from '../countries';
import { getTimezoneOptions, timeZonesOf } from './timezones';

describe('time zone options', () => {
  const ids = getTimezoneOptions().map((o) => o.id);

  it('lists every zone once, whatever names the browser knows it by', () => {
    const zone = (id: string) =>
      new Intl.DateTimeFormat('en', { timeZone: id }).resolvedOptions().timeZone;
    const zones = ids.map(zone);
    expect(new Set(zones).size).toBe(ids.length);
    expect([...zones].sort()).toEqual(
      [...new Set(['UTC', ...Intl.supportedValuesOf('timeZone')].map(zone))].sort(),
    );
  });

  it('uses the current names, and still finds the former ones', () => {
    expect(ids).toEqual(expect.arrayContaining(['Asia/Kolkata', 'Europe/Kyiv', 'America/Nuuk']));
    expect(ids).not.toContain('Asia/Calcutta');
    expect(ids).not.toContain('Europe/Kiev');
    const found = getTimezoneOptions().filter((o) => o.searchText.includes('calcutta'));
    expect(found.map((o) => o.id)).toEqual(['Asia/Kolkata']);
  });

  it("knows a country's zones by the same names", () => {
    expect(timeZonesOf('IN')).toEqual(['Asia/Kolkata']);
    expect(timeZonesOf('US').length).toBeGreaterThan(1);
    expect(timeZonesOf('')).toEqual([]);
  });
});

describe('country options', () => {
  it('names every country and has a currency for each', () => {
    expect(COUNTRY_OPTIONS.filter((c) => c.name === c.code)).toEqual([]);
    expect(COUNTRY_OPTIONS.filter((c) => currenciesOf(c.code).length === 0)).toEqual([]);
    expect(currencyLabel('GBP')).toBe('GBP · British Pound');
  });
});

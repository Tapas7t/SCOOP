import { readFileSync } from 'node:fs';
import { isSupportedCountry } from 'libphonenumber-js/max';
import { describe, expect, it } from 'vitest';
import { COUNTRY_CODES, currenciesOf } from './countries.js';

describe('countries and their currencies', () => {
  it('lists each country once, with currencies that can be formatted and phone rules', () => {
    const known = new Set(Intl.supportedValuesOf('currency'));
    expect(COUNTRY_CODES.length).toBeGreaterThan(230);
    expect([...COUNTRY_CODES]).toEqual([...new Set(COUNTRY_CODES)].sort());
    expect(COUNTRY_CODES.filter((c) => !isSupportedCountry(c))).toEqual([]);
    expect(COUNTRY_CODES.filter((c) => currenciesOf(c).length === 0)).toEqual([]);
    expect(COUNTRY_CODES.flatMap(currenciesOf).filter((c) => !known.has(c))).toEqual([]);
    expect(currenciesOf('ZZ')).toEqual([]);
  });

  it('is the same table as in the web app', () => {
    const table = (path: string) =>
      /`([^`]+)`/.exec(readFileSync(new URL(path, import.meta.url), 'utf8'))?.[1]?.split(/\s+/);
    const own = table('./countries.ts');
    expect(own?.length).toBeGreaterThan(230);
    expect(table('../../../../frontend/src/features/platform/countries.ts')).toEqual(own);
  });
});

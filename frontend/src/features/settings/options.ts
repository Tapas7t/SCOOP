// Choices for the General settings, built from the browser's Intl data (no lists to maintain).
import { currentName } from '../platform/components/timezones';

const regionNames = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
const currencyNames = new Intl.DisplayNames(['en'], { type: 'currency', fallback: 'none' });
// Codes Intl names but that are not countries.
const NOT_COUNTRIES = new Set(['EU', 'EZ', 'UN', 'ZZ', 'QO', 'XA', 'XB', 'AQ']);

let countries: { code: string; name: string }[] | null = null;
/** ISO 3166-1 alpha-2 countries, by name. */
export function countryOptions(): { code: string; name: string }[] {
  if (countries) return countries;
  const list: { code: string; name: string }[] = [];
  for (let a = 65; a <= 90; a += 1) {
    for (let b = 65; b <= 90; b += 1) {
      const code = String.fromCharCode(a, b);
      if (NOT_COUNTRIES.has(code)) continue;
      const name = regionNames.of(code);
      if (name && name !== code) list.push({ code, name });
    }
  }
  countries = list.sort((x, y) => x.name.localeCompare(y.name));
  return countries;
}

export function currencyOptions(): { code: string; name: string }[] {
  return Intl.supportedValuesOf('currency')
    .map((code) => ({ code, name: currencyNames.of(code) ?? code }))
    .filter((c) => c.name !== c.code);
}

let zones: string[] | null = null;
/**
 * IANA time zones, each once under its current name (browsers also list former ones, such as
 * Asia/Calcutta). The saved one is always there as saved, in place of its current name.
 */
export function timeZoneOptions(current: string): string[] {
  zones ??= [...new Set(Intl.supportedValuesOf('timeZone').map(currentName))].sort();
  if (zones.includes(current)) return zones;
  return [current, ...zones.filter((zone) => zone !== currentName(current))];
}

/** "UTC+05:30" for a zone, now. */
export function utcOffset(timeZone: string): string {
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
      .formatToParts(new Date())
      .find((p) => p.type === 'timeZoneName')?.value;
    return part === 'GMT' ? 'UTC+00:00' : (part ?? '').replace('GMT', 'UTC');
  } catch {
    return '';
  }
}

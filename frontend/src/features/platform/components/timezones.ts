export interface TimezoneOption {
  id: string;
  label: string;
  region: string;
  offset: string;
  searchText: string;
}

const FALLBACK_TIMEZONES = [
  'Asia/Kolkata',
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Toronto',
  'America/Sao_Paulo',
  'Europe/London',
  'Europe/Dublin',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Amsterdam',
  'Europe/Madrid',
  'Europe/Zurich',
  'Africa/Johannesburg',
  'Africa/Cairo',
  'Asia/Dubai',
  'Asia/Riyadh',
  'Asia/Karachi',
  'Asia/Dhaka',
  'Asia/Bangkok',
  'Asia/Singapore',
  'Asia/Hong_Kong',
  'Asia/Tokyo',
  'Asia/Seoul',
  'Australia/Sydney',
  'Australia/Melbourne',
  'Pacific/Auckland',
] as const;

// Browsers still list these zones under names IANA has replaced (Chrome: Asia/Calcutta).
const RENAMED: Record<string, string> = {
  'Africa/Asmera': 'Africa/Asmara',
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'America/Catamarca': 'America/Argentina/Catamarca',
  'America/Coral_Harbour': 'America/Atikokan',
  'America/Cordoba': 'America/Argentina/Cordoba',
  'America/Godthab': 'America/Nuuk',
  'America/Indianapolis': 'America/Indiana/Indianapolis',
  'America/Jujuy': 'America/Argentina/Jujuy',
  'America/Louisville': 'America/Kentucky/Louisville',
  'America/Mendoza': 'America/Argentina/Mendoza',
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
  'Europe/Kiev': 'Europe/Kyiv',
  'Pacific/Enderbury': 'Pacific/Kanton',
  'Pacific/Ponape': 'Pacific/Pohnpei',
  'Pacific/Truk': 'Pacific/Chuuk',
};
const FORMER_NAMES = new Map(Object.entries(RENAMED).map(([old, now]) => [now, old]));

/** One name per zone, whichever of its names is given; the current one if the browser knows it. */
export function currentName(id: string): string {
  let known: string;
  try {
    known = new Intl.DateTimeFormat('en', { timeZone: id }).resolvedOptions().timeZone;
  } catch {
    return id;
  }
  const renamed = RENAMED[known];
  return renamed !== undefined && isValidIanaTimeZone(renamed) ? renamed : known;
}

/** A country's time zones; empty when this browser can't tell. */
export function timeZonesOf(country: string): string[] {
  if (!country) return [];
  try {
    const locale = new Intl.Locale(`und-${country}`) as Intl.Locale & {
      getTimeZones?: () => string[] | undefined;
      timeZones?: string[];
    };
    return [...new Set((locale.getTimeZones?.() ?? locale.timeZones ?? []).map(currentName))];
  } catch {
    return [];
  }
}

export function isValidIanaTimeZone(value: string): boolean {
  if (!value.trim()) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function formatUtcOffset(timeZone: string, now = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'shortOffset',
    }).formatToParts(now);
    const raw = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
    if (raw === 'GMT' || raw === 'UTC') return 'UTC+00:00';
    const match = /^GMT([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(raw);
    if (!match) return raw.replace('GMT', 'UTC');
    const sign = match[1] ?? '+';
    const hours = (match[2] ?? '00').padStart(2, '0');
    const mins = (match[3] ?? '00').padStart(2, '0');
    return `UTC${sign}${hours}:${mins}`;
  } catch {
    return 'UTC';
  }
}

export function formatReadableTimezone(id: string): { label: string; region: string } {
  const parts = id.split('/');
  const region = parts[0]?.replace(/_/g, ' ') ?? 'Global';
  const city = parts.slice(1).join(' / ').replace(/_/g, ' ');
  return {
    label: city ? `${city} (${region})` : region,
    region,
  };
}

function getAllTimezones(): string[] {
  const intlWithSupported = Intl as typeof Intl & {
    supportedValuesOf?: (key: string) => string[];
  };
  try {
    if (typeof intlWithSupported.supportedValuesOf === 'function') {
      const supported = intlWithSupported.supportedValuesOf('timeZone');
      if (supported.length > 0) {
        return [
          ...new Set<string>([...FALLBACK_TIMEZONES.filter(isValidIanaTimeZone), ...supported]),
        ];
      }
    }
  } catch {
    // Fallback below when supportedValuesOf is unavailable.
  }
  return FALLBACK_TIMEZONES.filter(isValidIanaTimeZone);
}

let cachedOptions: TimezoneOption[] | null = null;

export function getTimezoneOptions(): TimezoneOption[] {
  if (cachedOptions) return cachedOptions;
  const now = new Date();
  cachedOptions = [...new Set(getAllTimezones().map(currentName))].map((id) => {
    const { label, region } = formatReadableTimezone(id);
    const offset = formatUtcOffset(id, now);
    return {
      id,
      label,
      region,
      offset,
      // The former name too: some people still look for Calcutta or Kiev.
      searchText: `${id} ${label} ${region} ${offset} ${FORMER_NAMES.get(id) ?? ''}`.toLowerCase(),
    };
  });
  return cachedOptions;
}

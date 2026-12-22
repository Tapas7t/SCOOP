// Phone number checks. Same library, data and rules as the API (backend/src/utils/phone.ts), which
// has the final say. Import this only from lazy-loaded screens: the number data is a large chunk
// of its own (vite.config.ts).
import { type CountryCode, parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { z } from 'zod';

const TYPED_PHONE = /^\+?[\d\s().-]+$/;

// Look-alikes that come with numbers copied from documents and websites. Only these are mapped;
// any other character is left for TYPED_PHONE to refuse. Keep in step with backend/src/utils/phone.ts.
function plainPhoneText(input: string): string {
  return input
    .replace(/\u200b/g, '') // zero-width space
    .replace(/[\u2011\u2013]/g, '-') // non-breaking hyphen, en dash
    .replace(/\uff0b/g, '+') // full-width plus
    .replace(/[\u0660-\u0669\u06f0-\u06f9\uff10-\uff19]/g, (digit) =>
      // Arabic-Indic (both forms) and full-width digits: each block starts at a multiple of 16.
      String(digit.charCodeAt(0) % 16),
    )
    .trim();
}

export const PHONE_ERROR =
  'Enter a valid phone number. For another country, start with + and its code.';

/** `country`: how to read a number typed without a +country code. */
export function isValidPhone(input: string, country: string): boolean {
  const typed = plainPhoneText(input);
  if (!TYPED_PHONE.test(typed)) return false;
  const parsed = parsePhoneNumberFromString(typed, {
    defaultCountry: country as CountryCode,
    extract: false,
  });
  return parsed?.isValid() === true;
}

export const phoneField = (country: string) =>
  z
    .string()
    .trim()
    .min(1, 'Enter a phone number')
    .refine((v) => v === '' || isValidPhone(v, country), { error: PHONE_ERROR });

/** May be empty. `saved`: the number already stored, never questioned while it is unchanged. */
export const optionalPhoneField = (country: string, saved: string | null = null) =>
  z
    .string()
    .trim()
    .refine((v) => v === '' || v === saved || isValidPhone(v, country), { error: PHONE_ERROR });

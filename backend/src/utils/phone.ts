// Phone normalisation (PRD §5: leads store phoneE164). Numbers without a country code are read
// in the business's default country.
import { type CountryCode, parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { AppError } from './AppError.js';

/** Returns the E.164 form ("+919876543210"), or null when the input isn't a valid number. */
export function toE164(input: string, defaultCountry: string): string | null {
  const parsed = parsePhoneNumberFromString(input, {
    defaultCountry: defaultCountry as CountryCode,
    extract: false,
  });
  return parsed?.isValid() === true ? parsed.number : null;
}

// Digits, spaces and the usual separators, with one optional leading "+". The parser alone also
// takes extensions ("ext 5") and stray symbols, and would quietly drop them.
const TYPED_PHONE = /^\+?[\d\s().-]+$/;

// Look-alikes that come with numbers copied from documents and websites. Only these are mapped;
// any other character is left for TYPED_PHONE to refuse. Keep in step with frontend/src/lib/phone.ts.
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

/** The rules for a phone number someone typed (or put in a file). null when it isn't valid. */
export function typedPhoneToE164(input: string, defaultCountry: string): string | null {
  const typed = plainPhoneText(input);
  return TYPED_PHONE.test(typed) ? toE164(typed, defaultCountry) : null;
}

/** Like toE164, but a bad number is a 400 VALIDATION_ERROR on `field`. Empty → null. */
export function normalisePhoneField(
  input: string | null | undefined,
  defaultCountry: string,
  field: string,
): string | null {
  if (input === null || input === undefined || input.trim() === '') return null;
  const e164 = typedPhoneToE164(input, defaultCountry);
  if (e164 === null) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed', {
      [field]: ['Must be a valid phone number'],
    });
  }
  return e164;
}

/** wa.me wants the number without "+". */
export function whatsappDigits(e164: string): string {
  return e164.replace(/^\+/, '');
}

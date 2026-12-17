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

/** Like toE164, but a bad number is a 400 VALIDATION_ERROR on `field`. Empty → null. */
export function normalisePhoneField(
  input: string | null | undefined,
  defaultCountry: string,
  field: string,
): string | null {
  if (input === null || input === undefined || input.trim() === '') return null;
  const e164 = toE164(input, defaultCountry);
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

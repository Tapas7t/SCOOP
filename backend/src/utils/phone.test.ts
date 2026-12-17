import { describe, expect, it } from 'vitest';
import { AppError } from './AppError.js';
import { normalisePhoneField, toE164 } from './phone.js';

describe('toE164', () => {
  it('reads national numbers in the default country', () => {
    expect(toE164('98765 43210', 'IN')).toBe('+919876543210');
    expect(toE164('098765-43210', 'IN')).toBe('+919876543210');
  });

  it('keeps an explicit country code', () => {
    expect(toE164('+44 20 7946 0958', 'IN')).toBe('+442079460958');
  });

  it('rejects invalid numbers', () => {
    expect(toE164('12345', 'IN')).toBeNull();
    expect(toE164('not a phone', 'IN')).toBeNull();
  });
});

describe('normalisePhoneField', () => {
  it('maps empty input to null and bad input to a field error', () => {
    expect(normalisePhoneField('', 'IN', 'phone')).toBeNull();
    expect(normalisePhoneField(null, 'IN', 'phone')).toBeNull();
    try {
      normalisePhoneField('123', 'IN', 'phone');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).fields).toEqual({ phone: ['Must be a valid phone number'] });
    }
  });
});

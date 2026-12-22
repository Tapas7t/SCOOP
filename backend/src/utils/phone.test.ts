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

  it.each([
    ['98765 43210', '+919876543210'],
    ['+44 20 7946 0958', '+442079460958'],
    ['+1 (212) 555-2368', '+12125552368'],
    ['+971 50 123 4567', '+971501234567'],
  ])('stores %s as %s', (typed, stored) => {
    expect(normalisePhoneField(typed, 'IN', 'phone')).toBe(stored);
  });

  it.each([
    ['too short', '98765'],
    ['too long', '987654321098765'],
    ['letters', 'abcdefghij'],
    ['letters after a number', '9876543210 ext 5'],
    ['odd punctuation', '98765#43210'],
    ['an unknown country code', '+999 98765 43210'],
    ['two plus signs', '++919876543210'],
  ])('rejects %s', (_name, typed) => {
    expect(() => normalisePhoneField(typed, 'IN', 'phone')).toThrow(AppError);
  });

  it.each([
    ['an en dash', '98765\u201343210'],
    ['a non-breaking hyphen', '98765\u201143210'],
    ['a zero-width space', '\u200b98765\u200b43210'],
    ['Arabic-Indic digits', '\u0669\u0668\u0667\u0666\u0665\u0664\u0663\u0662\u0661\u0660'],
    ['Persian/Urdu digits', '\u06f9\u06f8\u06f7\u06f6\u06f5\u06f4\u06f3\u06f2\u06f1\u06f0'],
    [
      'full-width digits',
      '\uff0b\uff19\uff11 \uff19\uff18\uff17\uff16\uff15\uff14\uff13\uff12\uff11\uff10',
    ],
  ])('stores a number pasted with %s in the usual form', (_name, typed) => {
    expect(normalisePhoneField(typed, 'IN', 'phone')).toBe('+919876543210');
  });

  it.each([
    ['only a zero-width space', '\u200b'],
    ['Devanagari digits', '\u096f\u096e\u096d\u096c\u096b\u096a\u0969\u0968\u0967\u0966'],
    ['superscript digits', '98765 4321\u2070'],
    ['circled digits', '98765 4321\u2460'],
    ['full-width letters', '98765 4321\uff21'],
    ['an em dash', '98765\u201443210'],
    ['a text-direction mark', '\u202a98765 43210\u202c'],
    ['a pasted extension', '98765\u201343210 ext 5'],
    ['too few pasted digits', '\uff19\uff18\uff17\uff16\uff15'],
  ])('still rejects %s', (_name, typed) => {
    expect(() => normalisePhoneField(typed, 'IN', 'phone')).toThrow(AppError);
  });
});

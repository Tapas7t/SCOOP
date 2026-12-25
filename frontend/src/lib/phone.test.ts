import { describe, expect, it } from 'vitest';
import { optionalPhoneField, PHONE_ERROR, phoneField } from './phone';

const errors = (value: string, country = 'IN') =>
  phoneField(country)
    .safeParse(value)
    .error?.issues.map((i) => i.message) ?? [];

describe('phoneField', () => {
  it.each([
    ['98765 43210', 'IN'],
    ['098765-43210', 'IN'],
    ['+44 20 7946 0958', 'IN'],
    ['+1 (212) 555-2368', 'IN'],
    ['050 123 4567', 'AE'],
  ])('accepts %s in %s', (value, country) => {
    expect(errors(value, country)).toEqual([]);
  });

  it.each([
    ['too short', '98765'],
    ['too long', '987654321098765'],
    ['letters', 'abcdefghij'],
    ['a number with letters', '9876543210 ext 5'],
    ['odd punctuation', '98765#43210'],
    ['an unknown country code', '+999 98765 43210'],
  ])('rejects %s', (_name, value) => {
    expect(errors(value)).toEqual([PHONE_ERROR]);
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
  ])('accepts a number pasted with %s', (_name, value) => {
    expect(errors(value)).toEqual([]);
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
  ])('still rejects %s', (_name, value) => {
    expect(errors(value)).toEqual([PHONE_ERROR]);
  });

  it('asks for a missing one', () => {
    expect(errors(' ')).toEqual(['Enter a phone number']);
  });
});

describe('optionalPhoneField', () => {
  it('may be empty, and leaves the saved number alone', () => {
    const field = optionalPhoneField('IN', '+911234');
    expect(field.safeParse('').success).toBe(true);
    expect(field.safeParse('+911234').success).toBe(true);
    expect(field.safeParse('+911235').success).toBe(false);
  });
});

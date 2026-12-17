import { describe, expect, it } from 'vitest';
import { formatMoney, formatPhone, parseMoneyToPaise, whatsappUrl } from './format';

describe('format helpers', () => {
  it('formats Indian numbers and builds wa.me links from E.164', () => {
    expect(formatPhone('+919876543210')).toBe('+91 98765 43210');
    expect(formatPhone('+442079460958')).toBe('+442079460958');
    expect(whatsappUrl('+919876543210')).toBe('https://wa.me/919876543210');
  });

  it('converts rupees to paise and back', () => {
    expect(parseMoneyToPaise('25,000')).toBe(2_500_000);
    expect(parseMoneyToPaise('199.99')).toBe(19_999);
    expect(parseMoneyToPaise('0')).toBeNull();
    expect(parseMoneyToPaise('12.345')).toBeNull();
    expect(parseMoneyToPaise('abc')).toBeNull();
    expect(formatMoney(2_500_000)).toBe('₹25,000');
  });
});

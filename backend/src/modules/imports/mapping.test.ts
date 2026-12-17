import { describe, expect, it } from 'vitest';
import { cleanHeaders, csvCell } from './csvFile.js';
import { suggestMapping } from './mapping.js';

describe('import helpers', () => {
  it('suggests a mapping from common header names', () => {
    expect(
      suggestMapping([
        'Full Name',
        'Mobile No',
        'E-mail',
        'City',
        'Lead Source',
        'Remarks',
        'Budget',
      ]),
    ).toEqual({
      name: 'Full Name',
      phone: 'Mobile No',
      email: 'E-mail',
      city: 'City',
      source: 'Lead Source',
      notes: 'Remarks',
    });
    expect(suggestMapping(['Budget', 'Alt Phone'])).toMatchObject({
      phone: 'Alt Phone',
      name: null,
    });
  });

  it('cleans headers and escapes formula cells on output', () => {
    expect(cleanHeaders(['Name', '', 'name', ' Phone  no '])).toEqual([
      'Name',
      'Column 2',
      'name (2)',
      'Phone no',
    ]);
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+919876543210')).toBe("'+919876543210");
    expect(csvCell('plain')).toBe('plain');
  });
});

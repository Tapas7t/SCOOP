import { describe, expect, it } from 'vitest';
import { cleanHeaders, csvCell } from './csvFile.js';
import { suggestMapping } from './mapping.js';

const none = {
  name: null,
  phone: null,
  email: null,
  city: null,
  source: null,
  notes: null,
  firstName: null,
  lastName: null,
};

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
      mapping: {
        name: 'Full Name',
        phone: 'Mobile No',
        email: 'E-mail',
        city: 'City',
        source: 'Lead Source',
        notes: 'Remarks',
        firstName: null,
        lastName: null,
      },
      uncertain: none,
    });
  });

  it('offers a look-alike as uncertain, never as the mapping', () => {
    const { mapping, uncertain } = suggestMapping(['Budget', 'Alt Phone', 'Company Name', 'Area']);
    expect(mapping).toEqual(none);
    expect(uncertain).toEqual({
      ...none,
      phone: 'Alt Phone',
      name: 'Company Name',
      city: 'Area',
    });
    // A sure match wins over a look-alike, wherever the columns stand.
    const both = suggestMapping(['Alt Phone', 'Phone']);
    expect(both.mapping.phone).toBe('Phone');
    expect(both.uncertain.phone).toBeNull();
  });

  it('uses first and last name only when there is no full name column', () => {
    const parts = suggestMapping(['First Name', 'Last Name', 'Phone', 'Company Name']);
    expect(parts.mapping).toMatchObject({
      name: null,
      firstName: 'First Name',
      lastName: 'Last Name',
    });
    expect(parts.uncertain).toEqual(none);
    const full = suggestMapping(['First Name', 'Last Name', 'Full Name']);
    expect(full.mapping).toMatchObject({ name: 'Full Name', firstName: null, lastName: null });
  });

  it('never offers one column twice, in any order', () => {
    const headers = ['Notes', 'Source', 'City', 'Email', 'Phone', 'Name', 'Phone Email Name'];
    const { mapping, uncertain } = suggestMapping(headers);
    const used = [...Object.values(mapping), ...Object.values(uncertain)].filter(Boolean);
    expect(new Set(used).size).toBe(used.length);
    expect(mapping).toMatchObject({ name: 'Name', phone: 'Phone', notes: 'Notes' });
  });

  it('cleans headers and escapes formula cells on output', () => {
    expect(cleanHeaders(['Name', '', 'name', ' Phone  no '])).toEqual([
      'Name',
      'Column 2',
      'name (2)',
      'Phone no',
    ]);
    // A repeated name never lands on one the file already uses.
    expect(cleanHeaders(['Phone', 'Phone', 'Phone (2)'])).toEqual([
      'Phone',
      'Phone (2)',
      'Phone (2) (2)',
    ]);
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+919876543210')).toBe("'+919876543210");
    expect(csvCell('plain')).toBe('plain');
  });
});

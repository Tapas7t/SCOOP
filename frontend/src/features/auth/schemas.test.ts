import { describe, expect, it } from 'vitest';
import { generateTemporaryPassword } from '../team/tempPassword';
import { emailField, loginSchema, newPasswordField, setPasswordSchema } from './schemas';

const STRONG = 'Correct-horse-9';
const errors = (value: string) =>
  newPasswordField.safeParse(value).error?.issues.map((i) => i.message) ?? [];

describe('newPasswordField', () => {
  it('accepts a strong password unchanged', () => {
    expect(newPasswordField.parse(STRONG)).toBe(STRONG);
  });

  it.each([
    ['empty', '', 'Enter a password'],
    ['missing uppercase', 'correct-horse-9', 'Add an uppercase letter (A-Z)'],
    ['missing lowercase', 'CORRECT-HORSE-9', 'Add a lowercase letter (a-z)'],
    ['missing number', 'Correct-horse-x', 'Add a number (0-9)'],
    ['missing special', 'Correcthorse99', 'Add a special character, such as ! @ # $ %'],
    ['too short', 'Aa1!aaaaaaa', 'Use at least 12 characters'],
    ['a trailing space', `${STRONG} `, 'Remove the spaces'],
    ['too long', `Aa1!${'a'.repeat(69)}`, 'Use at most 72 characters'],
  ])('rejects: %s', (_name, value, message) => {
    expect(errors(value)).toEqual([message]);
  });

  it('rejects a confirmation that differs', () => {
    const result = setPasswordSchema.safeParse({
      password: STRONG,
      confirmPassword: 'Other-horse-9',
    });
    expect(result.error?.issues).toMatchObject([
      { path: ['confirmPassword'], message: "Passwords don't match" },
    ]);
  });

  it('generated temporary passwords always pass', () => {
    for (let i = 0; i < 300; i += 1) expect(errors(generateTemporaryPassword())).toEqual([]);
  });
});

describe('emailField', () => {
  it('trims and lower-cases', () => {
    expect(emailField.parse('  Asha.K+leads@Example.CO.IN ')).toBe('asha.k+leads@example.co.in');
  });

  it('asks for a missing one', () => {
    expect(emailField.safeParse('  ').error?.issues.map((i) => i.message)).toEqual([
      'Enter an email address',
    ]);
  });

  it.each(['asha.example.com', 'asha@', '@example.com', 'as ha@example.com', 'a@b@c.com'])(
    'rejects %s',
    (value) => {
      expect(emailField.safeParse(value).success).toBe(false);
    },
  );
});

describe('loginSchema', () => {
  it('accepts passwords from before the current rules', () => {
    expect(loginSchema.safeParse({ identifier: 'a@b.example', password: 'old pass' }).success).toBe(
      true,
    );
  });

  it('rejects a half-typed email', () => {
    expect(loginSchema.safeParse({ identifier: 'a@', password: 'x' }).success).toBe(false);
  });
});

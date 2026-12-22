// Rules for new passwords, emails and phone numbers, checked on every body that carries them.
import { describe, expect, it } from 'vitest';
import { platformPasswordSchema } from '../platform/platform.schemas.js';
import { createMemberBody } from '../team/team.schemas.js';
import {
  acceptInviteBody,
  changePasswordBody,
  emailSchema,
  loginBody,
  passwordSchema,
  resetPasswordBody,
  signupBody,
} from './auth.schemas.js';

const STRONG = 'Correct-horse-9';

const messages = (value: string) =>
  passwordSchema.safeParse(value).error?.issues.map((i) => i.message) ?? [];

describe('password policy', () => {
  it.each([STRONG, 'Aa1!aaaaaaaa', 'P@ssw0rd#^&*', 'Ünïcode-Pass-9'])('accepts %s', (value) => {
    expect(passwordSchema.parse(value)).toBe(value);
  });

  it.each([
    ['missing uppercase', 'correct-horse-9', 'Must include an uppercase letter (A-Z)'],
    ['missing lowercase', 'CORRECT-HORSE-9', 'Must include a lowercase letter (a-z)'],
    ['missing number', 'Correct-horse-x', 'Must include a number (0-9)'],
    ['missing special', 'Correcthorse99', 'Must include a special character, e.g. ! @ # $ %'],
    ['too short', 'Aa1!aaaaaaa', 'Must be at least 12 characters'],
    ['a space inside', 'Correct horse-9', 'Must not contain spaces'],
    ['a leading space', ` ${STRONG}`, 'Must not contain spaces'],
    ['a trailing space', `${STRONG} `, 'Must not contain spaces'],
    ['a tab', `${STRONG}\t`, 'Must not contain spaces'],
    ['too long', `Aa1!${'a'.repeat(69)}`, 'Must be at most 72 bytes'],
  ])('rejects %s', (_name, value, message) => {
    expect(messages(value)).toEqual([message]);
  });

  it('covers every request that sets a password', () => {
    const token = 't'.repeat(32);
    const signup = {
      businessName: 'Biz',
      industry: 'education',
      name: 'Asha',
      email: 'a@b.example',
      phone: '9810012345',
    };
    const member = { name: 'Asha', phone: '9810012345', role: 'agent' };
    const accepts = (password: string) => [
      signupBody.safeParse({ ...signup, password }).success,
      acceptInviteBody.safeParse({ token, name: 'Asha', password }).success,
      resetPasswordBody.safeParse({ token, password }).success,
      changePasswordBody.safeParse({ currentPassword: 'old', newPassword: password }).success,
      createMemberBody.safeParse({ ...member, temporaryPassword: password }).success,
      platformPasswordSchema.safeParse(password).success,
    ];
    expect(accepts(STRONG)).toEqual(Array(6).fill(true));
    expect(accepts('correct-horse-9')).toEqual(Array(6).fill(false));
  });

  it('never applies to signing in, nor to the current password', () => {
    expect(loginBody.parse({ identifier: 'a@b.example', password: 'old pass' }).password).toBe(
      'old pass',
    );
    expect(
      changePasswordBody.safeParse({ currentPassword: 'old pass', newPassword: STRONG }).success,
    ).toBe(true);
  });
});

describe('emailSchema', () => {
  it('trims and lower-cases', () => {
    expect(emailSchema.parse('  Asha.K+leads@Example.CO.IN ')).toBe('asha.k+leads@example.co.in');
  });

  it.each([
    '',
    '   ',
    'asha.example.com',
    'asha@',
    '@example.com',
    'as ha@example.com',
    'a@b@c.com',
  ])('rejects "%s"', (value) => {
    expect(emailSchema.safeParse(value).success).toBe(false);
  });

  it('says an empty one is required', () => {
    expect(emailSchema.safeParse('').error?.issues.map((i) => i.message)).toEqual([
      'Email is required',
    ]);
  });
});

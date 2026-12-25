// What a new password must contain. The API enforces the same rules
// (backend/src/modules/auth/passwordPolicy.ts): change both together.
// Never used on sign-in: older passwords keep working.

export interface PasswordRule {
  id: string;
  /** Shown in the live checklist. */
  label: string;
  /** Shown as the field's error. */
  error: string;
  test: (value: string) => boolean;
}

export const PASSWORD_RULES: readonly PasswordRule[] = [
  {
    id: 'length',
    label: 'At least 12 characters',
    error: 'Use at least 12 characters',
    test: (v) => Array.from(v).length >= 12,
  },
  {
    id: 'upper',
    label: 'One uppercase letter',
    error: 'Add an uppercase letter (A-Z)',
    test: (v) => /[A-Z]/.test(v),
  },
  {
    id: 'lower',
    label: 'One lowercase letter',
    error: 'Add a lowercase letter (a-z)',
    test: (v) => /[a-z]/.test(v),
  },
  {
    id: 'number',
    label: 'One number',
    error: 'Add a number (0-9)',
    test: (v) => /[0-9]/.test(v),
  },
  {
    id: 'special',
    label: 'One special character',
    error: 'Add a special character, such as ! @ # $ %',
    test: (v) => /[\p{P}\p{S}]/u.test(v),
  },
  {
    id: 'spaces',
    label: 'No spaces',
    error: 'Remove the spaces',
    // An empty field hasn't earned a tick yet.
    test: (v) => v !== '' && !/\s/.test(v),
  },
];

/** The API's upper limit; too rare to list, so only shown as an error. */
export function isPasswordTooLong(value: string): boolean {
  return new TextEncoder().encode(value).length > 72;
}

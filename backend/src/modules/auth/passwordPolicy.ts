// What a new password must contain. The web app shows the same list while typing
// (frontend/src/features/auth/passwordPolicy.ts): change both together.
//
// Only for setting a password. Sign-in never checks it: passwords chosen under older rules keep
// working until their owner changes them.

export const PASSWORD_MIN_LENGTH = 12;
/** bcrypt hashes from before Argon2id ignore everything after 72 bytes; kept as the upper limit. */
export const PASSWORD_MAX_BYTES = 72;

export const PASSWORD_RULES: readonly { message: string; test: (value: string) => boolean }[] = [
  {
    message: `Must be at least ${String(PASSWORD_MIN_LENGTH)} characters`,
    test: (v) => Array.from(v).length >= PASSWORD_MIN_LENGTH,
  },
  { message: 'Must include an uppercase letter (A-Z)', test: (v) => /[A-Z]/.test(v) },
  { message: 'Must include a lowercase letter (a-z)', test: (v) => /[a-z]/.test(v) },
  { message: 'Must include a number (0-9)', test: (v) => /[0-9]/.test(v) },
  {
    message: 'Must include a special character, e.g. ! @ # $ %',
    test: (v) => /[\p{P}\p{S}]/u.test(v),
  },
  { message: 'Must not contain spaces', test: (v) => !/\s/.test(v) },
  {
    message: `Must be at most ${String(PASSWORD_MAX_BYTES)} bytes`,
    test: (v) => Buffer.byteLength(v, 'utf8') <= PASSWORD_MAX_BYTES,
  },
];

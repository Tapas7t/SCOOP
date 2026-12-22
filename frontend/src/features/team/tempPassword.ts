// Temporary passwords for members an admin creates (TEAM-6).
import { PASSWORD_RULES } from '../auth/passwordPolicy';

/** Easy to read out over the phone: no 0/O or 1/l/I. Always meets the password rules. */
export function generateTemporaryPassword(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  // Bytes past the last whole multiple are skipped, so every character is equally likely.
  const limit = 256 - (256 % alphabet.length);
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const chars = Array.from(bytes)
      .filter((b) => b < limit)
      .slice(0, 12)
      .map((b) => alphabet[b % alphabet.length])
      .join('');
    const password = `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8)}`;
    // About one in ten lacks a digit (or a letter case): draw again.
    if (chars.length === 12 && PASSWORD_RULES.every((rule) => rule.test(password))) return password;
  }
}

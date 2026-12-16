// Password hashing with bcrypt (bcryptjs: pure JS, no native build).
import bcrypt from 'bcryptjs';

/** Cost 12 in real use (blueprint: at least 10); 4 under Vitest so tests stay fast. */
export const BCRYPT_ROUNDS = process.env.NODE_ENV === 'test' ? 4 : 12;

const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

let dummyHash: Promise<string> | undefined;

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

/**
 * Constant-work check: with no usable hash (unknown email, invited user, seed placeholder)
 * it still runs one bcrypt comparison, so response time doesn't reveal whether the account exists.
 */
export async function verifyPassword(
  password: string,
  hash: string | null | undefined,
): Promise<boolean> {
  if (typeof hash !== 'string' || !BCRYPT_HASH.test(hash)) {
    dummyHash ??= bcrypt.hash('timing-equaliser', BCRYPT_ROUNDS);
    await bcrypt.compare(password, await dummyHash);
    return false;
  }
  return bcrypt.compare(password, hash);
}

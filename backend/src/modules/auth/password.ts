// Password hashing: Argon2id (RFC 9106) for every new hash; bcrypt hashes from before the switch
// still verify, and are replaced with Argon2id on the user's next successful sign-in.
//
// Library: `argon2` (node-argon2, the reference C implementation with prebuilt binaries for
// Linux, macOS and Windows), not Node's built-in crypto.argon2 (still a release candidate).
// Hashes are PHC strings: $argon2id$v=19$m=<KiB>,t=<passes>,p=<lanes>$<salt>$<hash>, so each
// hash carries its own parameters and stronger settings later need no migration.
import argon2 from 'argon2';
import bcrypt from 'bcryptjs';

/**
 * OWASP Password Storage Cheat Sheet, first Argon2id option: 19 MiB, 2 passes, 1 lane.
 * Memory per hash is the cost that matters on a small API host: libuv runs at most 4 hashes at
 * once, so the peak is about 76 MiB. Raise memoryCost (never lower it) as hosts grow; existing
 * hashes are upgraded on sign-in (needsUpgrade).
 * Tests use the minimum work so the suite stays fast (as bcrypt used cost 4 there).
 */
export const ARGON2_PARAMS =
  process.env.NODE_ENV === 'test'
    ? { memoryCost: 1024, timeCost: 1, parallelism: 1 }
    : { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const ARGON2ID_HASH =
  /^\$argon2id\$v=(\d+)\$m=(\d+),t=(\d+),p=(\d+)\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/;

let dummyHash: Promise<string> | undefined;

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id, ...ARGON2_PARAMS });
}

/** Which scheme a stored hash uses; null for anything else (no password, a placeholder). */
export function hashScheme(hash: string | null | undefined): 'argon2id' | 'bcrypt' | null {
  if (typeof hash !== 'string') return null;
  if (ARGON2ID_HASH.test(hash)) return 'argon2id';
  if (BCRYPT_HASH.test(hash)) return 'bcrypt';
  return null;
}

/**
 * True when a hash that just verified should be replaced: every bcrypt hash, and an Argon2id
 * hash weaker than ARGON2_PARAMS (older version, less memory or fewer passes). A hash that is
 * already as strong or stronger is kept: an upgrade never lowers a parameter.
 */
export function needsUpgrade(hash: string): boolean {
  const scheme = hashScheme(hash);
  if (scheme === 'bcrypt') return true;
  if (scheme !== 'argon2id') return false;
  const [, version, memory, passes] = ARGON2ID_HASH.exec(hash) ?? [];
  return (
    Number(version) < 0x13 ||
    Number(memory) < ARGON2_PARAMS.memoryCost ||
    Number(passes) < ARGON2_PARAMS.timeCost
  );
}

/**
 * Constant-work check: with no usable hash (unknown email, invited user, seed placeholder)
 * it still runs one Argon2id verification, so response time doesn't reveal whether the
 * account exists. A malformed hash never throws: it just doesn't match.
 */
export async function verifyPassword(
  password: string,
  hash: string | null | undefined,
): Promise<boolean> {
  const scheme = hashScheme(hash);
  if (typeof hash === 'string' && scheme === 'bcrypt') return bcrypt.compare(password, hash);
  if (typeof hash === 'string' && scheme === 'argon2id') {
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }
  dummyHash ??= hashPassword('timing-equaliser');
  await argon2.verify(await dummyHash, password).catch(() => false);
  return false;
}

/**
 * Re-hashes a password that just verified against `currentHash`, when needsUpgrade says so,
 * and stores it with `save(expectedOldHash, newHash)`, a compare-and-swap that writes only if
 * the stored hash is still the one that verified. Two concurrent sign-ins then write at most
 * once each and both new hashes are valid; a password changed in the meantime is never
 * overwritten. Returns whether this call replaced the hash. Never throws: a failed upgrade
 * leaves the old hash, which still works.
 */
export async function upgradeHashIfNeeded(
  password: string,
  currentHash: string,
  save: (expectedOldHash: string, newHash: string) => Promise<boolean>,
): Promise<boolean> {
  if (!needsUpgrade(currentHash)) return false;
  try {
    return await save(currentHash, await hashPassword(password));
  } catch {
    return false;
  }
}

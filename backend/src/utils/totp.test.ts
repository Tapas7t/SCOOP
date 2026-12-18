import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret } from './secretBox.js';
import { base32Decode, base32Encode, hotp, otpauthUri, totp, verifyTotp } from './totp.js';

// RFC 6238 appendix B: SHA-1 secret "12345678901234567890", 8 digits; we use the last 6.
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));
const KEY = 'ab'.repeat(32);

describe('TOTP (RFC 6238)', () => {
  it('matches the RFC test vectors', () => {
    expect(totp(RFC_SECRET, 59_000)).toBe('287082');
    expect(totp(RFC_SECRET, 1_111_111_109_000)).toBe('081804');
    expect(totp(RFC_SECRET, 1_234_567_890_000)).toBe('005924');
    expect(totp(RFC_SECRET, 2_000_000_000_000)).toBe('279037');
    expect(hotp(RFC_SECRET, 0)).toBe('755224'); // RFC 4226 appendix D
  });

  it('round-trips base32', () => {
    const bytes = Buffer.from([0, 1, 2, 250, 251, 252, 253, 254, 255, 7]);
    expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
  });

  it('accepts one step of drift, refuses older codes and replays', () => {
    const t = 1_700_000_000_000;
    expect(verifyTotp(RFC_SECRET, totp(RFC_SECRET, t), { time: t })).not.toBeNull();
    expect(verifyTotp(RFC_SECRET, totp(RFC_SECRET, t - 30_000), { time: t })).not.toBeNull();
    expect(verifyTotp(RFC_SECRET, totp(RFC_SECRET, t - 90_000), { time: t })).toBeNull();
    const step = verifyTotp(RFC_SECRET, totp(RFC_SECRET, t), { time: t });
    expect(verifyTotp(RFC_SECRET, totp(RFC_SECRET, t), { time: t, lastUsedStep: step })).toBeNull();
    expect(verifyTotp(RFC_SECRET, '12345', { time: t })).toBeNull();
    expect(verifyTotp(RFC_SECRET, 'abcdef', { time: t })).toBeNull();
  });

  it('builds an otpauth URI', () => {
    expect(otpauthUri('ABC', 'me@scoop.example')).toBe(
      'otpauth://totp/Scoop%20Platform%3Ame%40scoop.example?secret=ABC&issuer=Scoop+Platform&algorithm=SHA1&digits=6&period=30',
    );
  });
});

describe('secretBox (AES-256-GCM)', () => {
  it('encrypts, decrypts, and detects tampering or a wrong key', () => {
    const sealed = encryptSecret('JBSWY3DPEHPK3PXP', KEY);
    expect(sealed).toMatch(/^v1:/);
    expect(sealed).not.toContain('JBSWY3DPEHPK3PXP');
    expect(encryptSecret('JBSWY3DPEHPK3PXP', KEY)).not.toBe(sealed); // random IV
    expect(decryptSecret(sealed, KEY)).toBe('JBSWY3DPEHPK3PXP');
    expect(() => decryptSecret(sealed, 'cd'.repeat(32))).toThrow();
    const raw = Buffer.from(sealed.slice(3), 'base64');
    raw[raw.length - 1] = (raw[raw.length - 1] ?? 0) ^ 1;
    expect(() => decryptSecret(`v1:${raw.toString('base64')}`, KEY)).toThrow();
  });
});

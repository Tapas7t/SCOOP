// Security checklist #5 (Argon2id, with bcrypt hashes upgraded on sign-in) and #17
// (15-minute, single-use password-reset links).
import argon2 from 'argon2';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runWithTenant, withoutTenantScope } from '../../db/tenantContext.js';
import { makeTenant } from '../../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp, TEST_AUTH_CONFIG, tokenFromMail } from '../../test/testApp.js';
import { stepAt, totp, TOTP_STEP_SECONDS } from '../../utils/totp.js';
import { createPlatformAdmin } from '../platform/platform.service.js';
import { PlatformAdmin } from '../platform/platformAdmin.model.js';
import type { TenantDocument } from '../tenants/tenant.model.js';
import { User, type UserDocument } from '../users/user.model.js';
import {
  ARGON2_PARAMS,
  hashPassword,
  hashScheme,
  needsUpgrade,
  upgradeHashIfNeeded,
  verifyPassword,
} from './password.js';
import { PASSWORD_RESET_TTL_MINUTES, PasswordReset } from './passwordReset.model.js';

const PASSWORD = 'correct-horse-battery';
const { app, mails } = createTestApp();
let tenant: TenantDocument;
let counter = 0;
const email = (prefix: string) => `${prefix}${String(++counter)}@pw.example`;

async function makeUser(address: string, passwordHash: string | undefined): Promise<UserDocument> {
  return runWithTenant({ tenantId: tenant.id, userId: null, role: 'system' }, () =>
    User.create({ name: 'Pat', email: address, role: 'agent', status: 'active', passwordHash }),
  );
}

async function storedHash(user: UserDocument): Promise<string> {
  const row = await withoutTenantScope('test: read hash', () =>
    User.findById(user._id).select('+passwordHash').orFail().lean(),
  );
  return row.passwordHash ?? '';
}

const login = (address: string, password = PASSWORD) =>
  request(app).post('/api/v1/auth/login').send({ email: address, password });

beforeAll(async () => {
  await startMemoryMongo();
  tenant = await makeTenant('Password Co');
}, 180_000);

afterAll(async () => {
  await stopMemoryMongo();
});

// ── #5 Argon2id ────────────────────────────────────────────────────────────
describe('Argon2id password hashing (checklist #5)', () => {
  it('hashes new passwords with Argon2id at the configured parameters, and verifies them', async () => {
    const hash = await hashPassword(PASSWORD);
    expect(hashScheme(hash)).toBe('argon2id');
    const { memoryCost, timeCost, parallelism } = ARGON2_PARAMS;
    expect(hash).toMatch(
      new RegExp(
        `^\\$argon2id\\$v=19\\$m=${String(memoryCost)},t=${String(timeCost)},p=${String(parallelism)}\\$`,
      ),
    );
    expect(await verifyPassword(PASSWORD, hash)).toBe(true);
    expect(await verifyPassword('wrong-password', hash)).toBe(false);
    // Salted: the same password never gives the same hash.
    expect(await hashPassword(PASSWORD)).not.toBe(hash);
  });

  it('production parameters are explicit and at least the OWASP Argon2id minimum', async () => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'production');
    try {
      const prod = await import('./password.js');
      expect(prod.ARGON2_PARAMS).toEqual({ memoryCost: 19_456, timeCost: 2, parallelism: 1 });
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it('still verifies bcrypt hashes from before the switch (cost 4 and production cost 12)', async () => {
    for (const cost of [4, 12]) {
      const legacy = await bcrypt.hash(PASSWORD, cost);
      expect(hashScheme(legacy)).toBe('bcrypt');
      expect(await verifyPassword(PASSWORD, legacy)).toBe(true);
      expect(await verifyPassword('wrong-password', legacy)).toBe(false);
    }
  });

  it('refuses missing, placeholder and malformed hashes without throwing', async () => {
    for (const hash of [
      null,
      undefined,
      '',
      '!seed-placeholder:not-a-bcrypt-hash:login-disabled',
      '$argon2id$v=19$m=1024,t=1,p=1$bm9wZQ$bm9wZQ',
      '$argon2i$v=19$m=1024,t=1,p=1$c2FsdHNhbHQ$aGFzaGhhc2g',
    ]) {
      expect(await verifyPassword(PASSWORD, hash)).toBe(false);
    }
  });

  it('upgrades a bcrypt hash to Argon2id on a successful sign-in, keeping the password', async () => {
    const address = email('legacy');
    const user = await makeUser(address, await bcrypt.hash(PASSWORD, 4));

    expect((await login(address)).status).toBe(200);
    const upgraded = await storedHash(user);
    expect(hashScheme(upgraded)).toBe('argon2id');
    expect(await verifyPassword(PASSWORD, upgraded)).toBe(true);

    // The next sign-in works with the new hash and leaves it alone.
    expect((await login(address)).status).toBe(200);
    expect(await storedHash(user)).toBe(upgraded);
  });

  it('does not upgrade on a wrong password, and the bcrypt hash keeps working', async () => {
    const address = email('wrong');
    const legacy = await bcrypt.hash(PASSWORD, 4);
    const user = await makeUser(address, legacy);
    const res = await login(address, 'not-the-password');
    expect(res.status).toBe(401);
    expect(await storedHash(user)).toBe(legacy);
    expect((await login(address)).status).toBe(200);
  });

  it('concurrent sign-ins upgrade once; every one succeeds and the final hash is valid', async () => {
    const address = email('race');
    const user = await makeUser(address, await bcrypt.hash(PASSWORD, 4));
    const writes = vi.spyOn(User, 'updateOne');

    const results = await Promise.all(Array.from({ length: 5 }, () => login(address)));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);

    const final = await storedHash(user);
    expect(hashScheme(final)).toBe('argon2id');
    expect(await verifyPassword(PASSWORD, final)).toBe(true);
    // Every upgrade write was conditional on the old bcrypt hash, so at most one of them hit.
    const filters = writes.mock.calls.map(
      ([filter]) => filter as unknown as Record<string, unknown>,
    );
    const upgradeFilters = filters.filter((filter) => Object.hasOwn(filter, 'passwordHash'));
    expect(upgradeFilters.length).toBeGreaterThanOrEqual(1);
    for (const filter of upgradeFilters) {
      expect(hashScheme(String(filter.passwordHash))).toBe('bcrypt');
    }
    writes.mockRestore();
    expect((await login(address)).status).toBe(200);
  });

  it('an upgrade never overwrites a password changed in the meantime (compare-and-swap)', async () => {
    const address = email('cas');
    const legacy = await bcrypt.hash(PASSWORD, 4);
    const user = await makeUser(address, legacy);
    // The password changes after this sign-in verified the old hash but before it upgrades.
    const changed = await hashPassword('changed-in-between');
    await withoutTenantScope('test: change password', () =>
      User.updateOne({ _id: user._id }, { $set: { passwordHash: changed } }),
    );
    const replaced = await upgradeHashIfNeeded(PASSWORD, legacy, async (oldHash, newHash) => {
      const result = await withoutTenantScope('test: upgrade', () =>
        User.updateOne(
          { _id: user._id, passwordHash: oldHash },
          { $set: { passwordHash: newHash } },
        ),
      );
      return result.modifiedCount === 1;
    });
    expect(replaced).toBe(false);
    expect(await storedHash(user)).toBe(changed);
  });

  it('never downgrades: a stronger Argon2id hash is kept, a weaker one is raised', async () => {
    const strong = await argon2.hash(PASSWORD, {
      type: argon2.argon2id,
      memoryCost: ARGON2_PARAMS.memoryCost * 4,
      timeCost: ARGON2_PARAMS.timeCost + 2,
      parallelism: 1,
    });
    expect(needsUpgrade(strong)).toBe(false);
    const strongUser = await makeUser(email('strong'), strong);
    expect((await login(strongUser.email ?? '')).status).toBe(200);
    expect(await storedHash(strongUser)).toBe(strong);

    const weak = await argon2.hash(PASSWORD, {
      type: argon2.argon2id,
      memoryCost: ARGON2_PARAMS.memoryCost / 2,
      timeCost: 1,
      parallelism: 1,
    });
    expect(needsUpgrade(weak)).toBe(true);
    const weakUser = await makeUser(email('weak'), weak);
    expect((await login(weakUser.email ?? '')).status).toBe(200);
    const raised = await storedHash(weakUser);
    expect(raised).not.toBe(weak);
    expect(raised).toContain(`m=${String(ARGON2_PARAMS.memoryCost)},`);
  });

  it('upgrades a platform owner’s bcrypt hash on a full (password + MFA) sign-in', async () => {
    const address = 'owner-legacy@pw.example';
    const { mfaSecret } = await createPlatformAdmin({
      email: address,
      name: 'Owner',
      password: PASSWORD,
      encryptionKey: TEST_AUTH_CONFIG.encryptionKey,
    });
    await PlatformAdmin.updateOne(
      { email: address },
      { $set: { passwordHash: await bcrypt.hash(PASSWORD, 4) } },
    );
    const code = totp(mfaSecret, stepAt(Date.now()) * TOTP_STEP_SECONDS * 1000);
    const res = await request(app)
      .post('/api/v1/platform/auth/login')
      .send({ email: address, password: PASSWORD, code });
    expect(res.status).toBe(200);
    const admin = await PlatformAdmin.findOne({ email: address }).select('+passwordHash').orFail();
    expect(hashScheme(admin.passwordHash)).toBe('argon2id');
    expect(await verifyPassword(PASSWORD, admin.passwordHash)).toBe(true);
  });

  it('never logs a password or a hash', async () => {
    const { logger } = await import('../../utils/logger.js');
    const spies = (['error', 'warn', 'info', 'debug'] as const).map((level) =>
      vi.spyOn(logger, level),
    );
    const address = email('quiet');
    const legacy = await bcrypt.hash(PASSWORD, 4);
    const user = await makeUser(address, legacy);
    await login(address, 'a-wrong-password');
    await login(address);
    const upgraded = await storedHash(user);
    const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
    for (const secret of [PASSWORD, 'a-wrong-password', legacy, upgraded, '$argon2id$', '$2a$']) {
      expect(logged).not.toContain(secret);
    }
    for (const spy of spies) spy.mockRestore();
  });
});

// ── #17 15-minute reset links ─────────────────────────────────────────────
describe('password reset links (checklist #17)', () => {
  const forgot = (address: string) =>
    request(app).post('/api/v1/auth/forgot-password').send({ email: address });
  const reset = (token: string, password: string) =>
    request(app).post('/api/v1/auth/reset-password').send({ token, password });

  async function resetLink(address: string): Promise<string> {
    const before = mails.length;
    await forgot(address);
    await vi.waitFor(() => {
      expect(mails.length).toBe(before + 1);
    });
    return tokenFromMail(mails.at(-1));
  }

  async function resetRecord(user: UserDocument) {
    return withoutTenantScope('test: read reset', () =>
      PasswordReset.findOne({ userId: user._id }).select('+tokenHash').lean(),
    );
  }

  it('expires 15 minutes after it is issued, and the email says so', async () => {
    expect(PASSWORD_RESET_TTL_MINUTES).toBe(15);
    const address = email('ttl');
    const user = await makeUser(address, await hashPassword(PASSWORD));
    const issuedFrom = Date.now();
    await resetLink(address);
    const issuedTo = Date.now();
    const record = await resetRecord(user);
    const expires = record?.expiresAt.getTime() ?? 0;
    expect(expires).toBeGreaterThanOrEqual(issuedFrom + 15 * 60_000);
    expect(expires).toBeLessThanOrEqual(issuedTo + 15 * 60_000);
    expect(mails.at(-1)?.text).toContain('within 15 minutes');
    expect(mails.at(-1)?.html).toContain('15 minutes');
    // Stored as a SHA-256 hash, never the token itself.
    const token = tokenFromMail(mails.at(-1));
    expect(record?.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(record?.tokenHash).not.toBe(token);
  });

  it('has a MongoDB TTL index on expiresAt (cleanup only: the app checks expiry itself)', async () => {
    await PasswordReset.init();
    const indexes = await PasswordReset.collection.indexes();
    const ttl = indexes.find((index) => index.key.expiresAt === 1);
    expect(ttl?.expireAfterSeconds).toBe(0);
  });

  it('accepts a valid link just before expiry, and the new hash is Argon2id', async () => {
    const address = email('valid');
    const user = await makeUser(address, await bcrypt.hash(PASSWORD, 4));
    const token = await resetLink(address);
    // 14 minutes 59 seconds after it was issued.
    await withoutTenantScope('test: nearly expired', () =>
      PasswordReset.updateOne(
        { userId: user._id },
        { $set: { expiresAt: new Date(Date.now() + 1_000) } },
      ),
    );
    expect((await reset(token, 'A-brand-new-password-1')).status).toBe(200);
    const hash = await storedHash(user);
    expect(hashScheme(hash)).toBe('argon2id');
    expect(await verifyPassword('A-brand-new-password-1', hash)).toBe(true);
    expect((await login(address, 'A-brand-new-password-1')).status).toBe(200);
  });

  it('refuses a link past 15 minutes even while MongoDB has not deleted the record yet', async () => {
    const address = email('expired');
    const user = await makeUser(address, await hashPassword(PASSWORD));
    const token = await resetLink(address);
    await withoutTenantScope('test: expire', () =>
      PasswordReset.updateOne(
        { userId: user._id },
        { $set: { expiresAt: new Date(Date.now() - 1) } },
      ),
    );
    const res = await reset(token, 'A-brand-new-password-1');
    expect(res.status).toBe(400);
    expect((res.body as { error: { code: string } }).error.code).toBe('INVALID_REQUEST');
    // The record is still there (TTL cleanup hasn't run), and the password is unchanged.
    expect(await resetRecord(user)).not.toBeNull();
    expect((await login(address)).status).toBe(200);
  });

  it('works once: a second use, an invalid token and a replaced link are refused', async () => {
    const address = email('once');
    await makeUser(address, await hashPassword(PASSWORD));
    const first = await resetLink(address);
    const second = await resetLink(address); // a new request replaces the earlier link
    expect((await reset(first, 'A-brand-new-password-1')).status).toBe(400);
    expect((await reset(second, 'A-brand-new-password-1')).status).toBe(200);
    expect((await reset(second, 'Yet-another-password-1')).status).toBe(400);
    expect((await reset('x'.repeat(43), 'Yet-another-password-1')).status).toBe(400);
    expect((await login(address, 'A-brand-new-password-1')).status).toBe(200);
  });

  it('concurrent uses of one link: exactly one succeeds', async () => {
    const address = email('concurrent');
    const user = await makeUser(address, await hashPassword(PASSWORD));
    const token = await resetLink(address);
    const results = await Promise.all(
      ['Password-one-1', 'Password-two-2', 'Password-three-3', 'Password-four-4'].map((p) =>
        reset(token, p),
      ),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 400, 400, 400]);
    // The one that won is the password now; the link is gone.
    const winner = ['Password-one-1', 'Password-two-2', 'Password-three-3', 'Password-four-4'][
      results.findIndex((r) => r.status === 200)
    ];
    expect(await verifyPassword(winner ?? '', await storedHash(user))).toBe(true);
    expect(await resetRecord(user)).toBeNull();
  });
});

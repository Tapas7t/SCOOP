// Test helper: an app wired with test secrets and a mailer that captures messages.
import type { AppConfig } from '../app.js';
import { createApp } from '../app.js';
import type { AuthConfig } from '../modules/auth/auth.config.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MailMessage } from '../services/mailer.js';

export const TEST_AUTH_CONFIG: AuthConfig = {
  accessTokenSecret: 'test-access-secret-'.padEnd(64, 'a'),
  platformTokenSecret: 'test-platform-secret-'.padEnd(64, 'p'),
  accessTokenTtl: '15m',
  refreshTokenTtlMs: 7 * 24 * 3_600_000,
  clientUrl: 'http://localhost:5173',
  secureCookies: false,
  encryptionKey: 'e7'.repeat(32),
};

export const ALLOWED_ORIGIN = 'http://localhost:5173';

export function createTestApp(overrides: Partial<AppConfig> = {}) {
  const mails: MailMessage[] = [];
  const app = createApp({
    nodeEnv: 'test',
    corsOrigins: [ALLOWED_ORIGIN],
    isDatabaseReady: () => false,
    auth: TEST_AUTH_CONFIG,
    mailer: {
      send(message) {
        mails.push(message);
        return Promise.resolve();
      },
    },
    // Feature tests make many requests from one IP (import polling, drill-down checks); the
    // limits themselves are tested with their real values (app.test.ts, auth.test.ts).
    rateLimits: {
      apiPerMinute: 100_000,
      apiPerIpPerMinute: 100_000,
      authPerMinute: 1_000,
      refreshPerSessionPerMinute: 1_000,
      unknownRefreshPerMinute: 1_000,
      sessionTrafficPerIpPerMinute: 1_000,
      importsPerHour: 1_000,
      exportsPerHour: 1_000,
      signupsPerHour: 1_000,
      inviteResendsPerHour: 1_000,
    },
    imports: {
      maxBytes: 10 * 1024 * 1024,
      maxRows: 50_000,
      uploadDir: join(tmpdir(), 'scoop-imports-test'),
    },
    ...overrides,
  });
  return { app, mails };
}

/** Pulls the #token=... value out of an invite or reset email. */
export function tokenFromMail(mail: MailMessage | undefined): string {
  const token = mail === undefined ? undefined : /#token=([A-Za-z0-9_-]+)/.exec(mail.text)?.[1];
  if (token === undefined) throw new Error('No token link in email');
  return token;
}

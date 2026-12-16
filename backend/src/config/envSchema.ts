// Environment schema (blueprint Section 3 + PRD Section 6 additions).
// Pure module: no side effects, safe to import in tests and scripts.
// Problems are reported by variable NAME and rule only; values are never included.
import { z } from 'zod';
import { dnsServersSchema } from './dns.js';

const secret = (minLength: number) =>
  z.string().min(minLength, `must be at least ${String(minLength)} characters`);

const httpUrl = z.url({ protocol: /^https?$/, error: 'must be an http(s) URL' });

const duration = z.string().regex(/^\d+[smhd]$/, 'must look like 15m, 12h or 7d');

const originList = z
  .string()
  .transform((raw) =>
    raw
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  )
  .pipe(
    z
      .array(
        z.string().refine(isOrigin, {
          error: 'each entry must be an origin like https://app.example.com (no path)',
        }),
      )
      .min(1, 'must list at least one origin'),
  );

function isOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value;
  } catch {
    return false;
  }
}

export const envSchema = z
  .object({
    // ── Server ──────────────────────────────────────────────────────────
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    LOG_LEVEL: z
      .enum(['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly'])
      .default('http'),

    // ── Database ────────────────────────────────────────────────────────
    MONGODB_URI: z
      .string()
      .regex(/^mongodb(\+srv)?:\/\//, 'must start with mongodb:// or mongodb+srv://')
      .regex(
        /^mongodb(\+srv)?:\/\/[^/]+\/[^/?]+/,
        'must include a database name before any "?" (e.g. .../scoop?retryWrites=true)',
      ),
    DNS_SERVERS: dnsServersSchema,

    // ── Frontend / CORS ─────────────────────────────────────────────────
    CLIENT_URL: httpUrl,
    CORS_ORIGINS: originList,

    // ── JWT ─────────────────────────────────────────────────────────────
    // TODO(auth step): make the three secrets required once auth is built.
    JWT_ACCESS_SECRET: secret(64).optional(),
    JWT_REFRESH_SECRET: secret(64).optional(),
    JWT_ACCESS_EXPIRES_IN: duration.default('15m'),
    JWT_REFRESH_EXPIRES_IN: duration.default('7d'),
    PLATFORM_JWT_SECRET: secret(64).optional(),

    // ── Google OAuth ────────────────────────────────────────────────────
    // TODO(auth step): optional by design (Google login is enabled only when all three are set).
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    GOOGLE_CALLBACK_URL: httpUrl.optional(),

    // ── Encryption ──────────────────────────────────────────────────────
    // TODO(auth step): required once third-party tokens are stored.
    ENCRYPTION_KEY: z
      .string()
      .regex(/^[0-9a-fA-F]{64}$/, 'must be 64 hex characters (32 bytes)')
      .optional(),

    // ── Email ───────────────────────────────────────────────────────────
    // TODO(invites step): required once invite / reset emails are sent.
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional(),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    EMAIL_FROM: z.email({ error: 'must be an email address' }).optional(),

    // ── Push notifications ──────────────────────────────────────────────
    // TODO(Phase 5): browser push is out of scope for v1.
    VAPID_PUBLIC_KEY: z.string().optional(),
    VAPID_PRIVATE_KEY: z.string().optional(),
    VAPID_EMAIL: z.string().optional(),

    // ── Monitoring ──────────────────────────────────────────────────────
    SENTRY_DSN: z.url({ error: 'must be a URL' }).optional(),

    // ── File storage for imports (PRD §6) ───────────────────────────────
    // TODO(import step): required in production once uploads exist.
    STORAGE_BUCKET: z.string().optional(),
    STORAGE_REGION: z.string().optional(),
    STORAGE_ACCESS_KEY_ID: z.string().optional(),
    STORAGE_SECRET_ACCESS_KEY: z.string().optional(),

    // ── Imports and phones (PRD IMP-1, IMP-4) ───────────────────────────
    IMPORT_MAX_ROWS: z.coerce.number().int().positive().default(50_000),
    IMPORT_MAX_MB: z.coerce.number().positive().default(10),
    DEFAULT_PHONE_COUNTRY: z
      .string()
      .regex(/^[A-Z]{2}$/, 'must be a 2-letter country code like IN')
      .default('IN'),
  })
  .superRefine((env, ctx) => {
    const secrets = [
      ['JWT_REFRESH_SECRET', env.JWT_REFRESH_SECRET],
      ['PLATFORM_JWT_SECRET', env.PLATFORM_JWT_SECRET],
    ] as const;
    for (const [name, value] of secrets) {
      if (value !== undefined && value === env.JWT_ACCESS_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: [name],
          message: 'must differ from JWT_ACCESS_SECRET',
        });
      }
    }
    if (
      env.PLATFORM_JWT_SECRET !== undefined &&
      env.PLATFORM_JWT_SECRET === env.JWT_REFRESH_SECRET
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['PLATFORM_JWT_SECRET'],
        message: 'must differ from JWT_REFRESH_SECRET',
      });
    }
  });

export type Env = z.output<typeof envSchema>;

export interface EnvProblem {
  name: string;
  kind: 'missing' | 'invalid';
  rule: string;
}

export type ParseEnvResult =
  { success: true; env: Env } | { success: false; problems: EnvProblem[] };

/** Validate a source such as process.env. Empty strings count as unset. */
export function parseEnv(source: Readonly<Record<string, string | undefined>>): ParseEnvResult {
  const cleaned: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && value.trim() !== '') cleaned[key] = value;
  }

  const result = envSchema.safeParse(cleaned);
  if (result.success) return { success: true, env: result.data };

  const problems = new Map<string, EnvProblem>();
  for (const issue of result.error.issues) {
    const name = String(issue.path[0] ?? '(root)');
    if (problems.has(name)) continue;
    const missing = !(name in cleaned);
    problems.set(name, {
      name,
      kind: missing ? 'missing' : 'invalid',
      rule: missing ? 'is required' : issue.message,
    });
  }
  return { success: false, problems: [...problems.values()] };
}

/** One line per problem, name and rule only; never the value. */
export function formatEnvProblems(problems: readonly EnvProblem[]): string[] {
  return problems.map((p) => `  - ${p.name} (${p.kind}): ${p.rule}`);
}

import { describe, expect, it } from 'vitest';
import { formatEnvProblems, parseEnv } from './envSchema.js';

const SECRET_PASSWORD = 'S3cretP4ssw0rd-do-not-print';

const valid = {
  MONGODB_URI: 'mongodb+srv://user:pw@cluster0.example.net/scoop?retryWrites=true',
  CLIENT_URL: 'http://localhost:5173',
  CORS_ORIGINS: 'http://localhost:5173',
  JWT_ACCESS_SECRET: 'a'.repeat(64),
  JWT_REFRESH_SECRET: 'b'.repeat(64),
  PLATFORM_JWT_SECRET: 'c'.repeat(64),
  ENCRYPTION_KEY: 'd'.repeat(64),
};

describe('parseEnv', () => {
  it('accepts the minimal dev config and applies defaults', () => {
    const result = parseEnv(valid);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.env.NODE_ENV).toBe('development');
    expect(result.env.PORT).toBe(5000);
    expect(result.env.CORS_ORIGINS).toEqual(['http://localhost:5173']);
    expect(result.env.DNS_SERVERS).toEqual([]);
    expect(result.env.DEFAULT_PHONE_COUNTRY).toBe('IN');
  });

  it('reports missing required variables by name; empty strings count as missing', () => {
    const result = parseEnv({ MONGODB_URI: valid.MONGODB_URI, CLIENT_URL: '' });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.problems).toEqual(
      expect.arrayContaining([
        { name: 'CLIENT_URL', kind: 'missing', rule: 'is required' },
        { name: 'CORS_ORIGINS', kind: 'missing', rule: 'is required' },
      ]),
    );
  });

  it('never includes a value in the problem output', () => {
    const result = parseEnv({
      ...valid,
      // No database name, so it is invalid; the password must not leak into messages.
      MONGODB_URI: `mongodb+srv://user:${SECRET_PASSWORD}@cluster0.example.net`,
      JWT_ACCESS_SECRET: SECRET_PASSWORD,
      CORS_ORIGINS: `https://app.example.com/${SECRET_PASSWORD}`,
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    const output = formatEnvProblems(result.problems).join('\n');
    expect(output).toContain('MONGODB_URI (invalid)');
    expect(output).toContain('JWT_ACCESS_SECRET (invalid)');
    expect(output).toContain('CORS_ORIGINS (invalid)');
    expect(output).not.toContain(SECRET_PASSWORD);
  });

  it('requires a database name in MONGODB_URI', () => {
    const result = parseEnv({
      ...valid,
      MONGODB_URI: 'mongodb+srv://u:p@cluster0.example.net/?x=1',
    });
    expect(result.success).toBe(false);
  });

  it('rejects invalid DNS_SERVERS and accepts IPv4/IPv6 lists', () => {
    expect(parseEnv({ ...valid, DNS_SERVERS: '1.1.1.1,dns.google' }).success).toBe(false);
    const ok = parseEnv({ ...valid, DNS_SERVERS: '1.1.1.1, 2606:4700:4700::1111' });
    expect(ok.success && ok.env.DNS_SERVERS).toEqual(['1.1.1.1', '2606:4700:4700::1111']);
  });

  it('rejects identical JWT secrets', () => {
    const same = 'e'.repeat(64);
    const result = parseEnv({ ...valid, JWT_ACCESS_SECRET: same, PLATFORM_JWT_SECRET: same });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.problems).toEqual([
      { name: 'PLATFORM_JWT_SECRET', kind: 'invalid', rule: 'must differ from JWT_ACCESS_SECRET' },
    ]);
  });

  it('requires the secrets and ENCRYPTION_KEY', () => {
    const result = parseEnv({
      MONGODB_URI: valid.MONGODB_URI,
      CLIENT_URL: valid.CLIENT_URL,
      CORS_ORIGINS: valid.CORS_ORIGINS,
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.problems.map((p) => p.name).sort()).toEqual([
      'ENCRYPTION_KEY',
      'JWT_ACCESS_SECRET',
      'JWT_REFRESH_SECRET',
      'PLATFORM_JWT_SECRET',
    ]);
  });

  it('requires email settings and the origin lock secret only in production', () => {
    const result = parseEnv({ ...valid, ...httpsOrigins, NODE_ENV: 'production' });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.problems.map((p) => p.name).sort()).toEqual([
      'EMAIL_FROM',
      'ORIGIN_LOCK_SECRET',
      'SMTP_HOST',
    ]);
  });
});

// ── Batch A: production configuration hardening ───────────────────────────
const httpsOrigins = {
  CLIENT_URL: 'https://app.example.com',
  CORS_ORIGINS: 'https://app.example.com',
};
const production = {
  ...valid,
  ...httpsOrigins,
  NODE_ENV: 'production',
  SMTP_HOST: 'smtp.example.com',
  EMAIL_FROM: 'no-reply@example.com',
  ORIGIN_LOCK_SECRET: 'origin-lock-secret-'.padEnd(40, 'x'),
};

function problemNames(source: Record<string, string>): string[] {
  const result = parseEnv(source);
  return result.success ? [] : result.problems.map((p) => p.name).sort();
}

describe('TRUST_PROXY', () => {
  it('is optional (the app then trusts 1 hop in production, 0 elsewhere)', () => {
    const result = parseEnv(valid);
    expect(result.success && result.env.TRUST_PROXY).toBeUndefined();
  });

  it('accepts a hop count from 0 to 5', () => {
    for (const hops of ['0', '1', '2', '5']) {
      const result = parseEnv({ ...valid, TRUST_PROXY: hops });
      expect(result.success && result.env.TRUST_PROXY).toBe(Number(hops));
    }
  });

  it('refuses anything that could trust arbitrary forwarded headers, or is malformed', () => {
    for (const bad of [
      'true',
      'false',
      '6',
      '-1',
      '1.5',
      '01',
      ' 1x',
      'loopback',
      '10.0.0.0/8',
      '2,3',
    ]) {
      expect(problemNames({ ...valid, TRUST_PROXY: bad }), bad).toEqual(['TRUST_PROXY']);
    }
  });
});

describe('production must be HTTPS', () => {
  it('a complete production config with https origins is valid', () => {
    expect(parseEnv(production).success).toBe(true);
  });

  it('refuses an http CLIENT_URL in production', () => {
    expect(problemNames({ ...production, CLIENT_URL: 'http://app.example.com' })).toEqual([
      'CLIENT_URL',
    ]);
  });

  it('refuses any http origin in CORS_ORIGINS in production', () => {
    expect(
      problemNames({
        ...production,
        CORS_ORIGINS: 'https://app.example.com,http://admin.example.com',
      }),
    ).toEqual(['CORS_ORIGINS']);
  });
});

describe('a deployed CLIENT_URL requires NODE_ENV=production', () => {
  it('refuses a public https CLIENT_URL outside production (development, test or unset)', () => {
    for (const nodeEnv of ['development', 'test', undefined]) {
      const source: Record<string, string> = { ...valid, ...httpsOrigins };
      if (nodeEnv !== undefined) source.NODE_ENV = nodeEnv;
      expect(problemNames(source), String(nodeEnv)).toEqual(['NODE_ENV']);
    }
  });

  it('still allows local https and plain http in development', () => {
    for (const url of [
      'https://localhost:5173',
      'https://app.localhost:5173',
      'https://127.0.0.1:5173',
      'http://localhost:5173',
    ]) {
      expect(parseEnv({ ...valid, CLIENT_URL: url, CORS_ORIGINS: url }).success, url).toBe(true);
    }
  });
});

// ── Zero-cost deployment: origin lock, Brevo, demo ────────────────────────
function without(source: Record<string, string>, name: string): Record<string, string> {
  return Object.fromEntries(Object.entries(source).filter(([key]) => key !== name));
}

describe('origin lock settings', () => {
  it('production may opt out explicitly with ORIGIN_LOCK=off', () => {
    const noSecret = without(production, 'ORIGIN_LOCK_SECRET');
    expect(problemNames(noSecret)).toEqual(['ORIGIN_LOCK_SECRET']);
    expect(parseEnv({ ...noSecret, ORIGIN_LOCK: 'off' }).success).toBe(true);
  });

  it('refuses short secrets and unresolved "$NAME" placeholders', () => {
    expect(problemNames({ ...production, ORIGIN_LOCK_SECRET: 'short' })).toEqual([
      'ORIGIN_LOCK_SECRET',
    ]);
    expect(
      problemNames({ ...production, ORIGIN_LOCK_SECRET: '$ORIGIN_LOCK_SECRET'.padEnd(40, 'x') }),
    ).toEqual(['ORIGIN_LOCK_SECRET']);
  });

  it('removes a pasted trailing newline or spaces, which HTTP would strip from the header', () => {
    const secret = 'pasted-lock-secret-'.padEnd(40, 'z');
    for (const pasted of [`${secret}\n`, `${secret} `, ` ${secret}\r\n`]) {
      const parsed = parseEnv({ ...production, ORIGIN_LOCK_SECRET: pasted });
      expect(parsed.success && parsed.env.ORIGIN_LOCK_SECRET).toBe(secret);
    }
  });

  it('refuses spaces, quotes or control characters inside the secret', () => {
    const base = 'inner-lock-secret-'.padEnd(40, 'q');
    for (const bad of [`${base} x`, `"${base}"`, `'${base}'`, `${base}\tx`]) {
      expect(problemNames({ ...production, ORIGIN_LOCK_SECRET: bad })).toEqual([
        'ORIGIN_LOCK_SECRET',
      ]);
    }
  });

  it('accepts a different previous secret for rotation, never the same one', () => {
    const previous = 'previous-lock-secret-'.padEnd(40, 'y');
    expect(parseEnv({ ...production, ORIGIN_LOCK_SECRET_PREVIOUS: previous }).success).toBe(true);
    expect(
      problemNames({ ...production, ORIGIN_LOCK_SECRET_PREVIOUS: production.ORIGIN_LOCK_SECRET }),
    ).toEqual(['ORIGIN_LOCK_SECRET_PREVIOUS']);
  });

  it('the hop diagnostic needs the lock and a well-formed tester hash', () => {
    expect(problemNames({ ...valid, ORIGIN_LOCK_HOP_DIAGNOSTIC: 'true' })).toEqual([
      'ORIGIN_LOCK_HOP_DIAGNOSTIC',
    ]);
    expect(
      problemNames({
        ...production,
        ORIGIN_LOCK_HOP_DIAGNOSTIC: 'true',
        ORIGIN_LOCK_TESTER_IP_SHA256: 'not-a-hash',
      }),
    ).toEqual(['ORIGIN_LOCK_TESTER_IP_SHA256']);
    expect(
      parseEnv({
        ...production,
        ORIGIN_LOCK_HOP_DIAGNOSTIC: 'true',
        ORIGIN_LOCK_TESTER_IP_SHA256: 'a'.repeat(64),
      }).success,
    ).toBe(true);
  });
});

describe('Brevo email settings', () => {
  it('production accepts BREVO_API_KEY instead of SMTP_HOST', () => {
    const noSmtp = without(production, 'SMTP_HOST');
    expect(parseEnv({ ...noSmtp, BREVO_API_KEY: 'xkeysib-'.padEnd(40, 'k') }).success).toBe(true);
  });

  it('refuses SMTP and Brevo together', () => {
    expect(problemNames({ ...production, BREVO_API_KEY: 'xkeysib-'.padEnd(40, 'k') })).toEqual([
      'BREVO_API_KEY',
    ]);
  });

  it('trims a pasted key and refuses one with spaces, line breaks or quotes inside', () => {
    const noSmtp = without(production, 'SMTP_HOST');
    const key = 'xkeysib-'.padEnd(40, 'k');
    const trimmed = parseEnv({ ...noSmtp, BREVO_API_KEY: ` ${key}\r\n` });
    expect(trimmed.success && trimmed.env.BREVO_API_KEY).toBe(key);
    for (const bad of [`${key} ${key}`, `${key}\n${key}`, `"${key}"`, `'${key}'`]) {
      const result = parseEnv({ ...noSmtp, BREVO_API_KEY: bad });
      expect(result.success).toBe(false);
      expect(JSON.stringify(result)).not.toContain(key);
    }
  });

  it('production needs a transport: no Brevo key and no SMTP host is refused', () => {
    expect(problemNames(without(production, 'SMTP_HOST'))).toEqual(['SMTP_HOST']);
  });

  it('never echoes the key in a problem', () => {
    const key = 'xkeysib-short';
    const result = parseEnv({ ...valid, BREVO_API_KEY: key });
    expect(JSON.stringify(result)).not.toContain(key);
  });
});

describe('DEMO_TENANT_IDS', () => {
  it('parses a comma-separated list of ids', () => {
    const result = parseEnv({
      ...valid,
      DEMO_TENANT_IDS: `${'a'.repeat(24)}, ${'b'.repeat(24)}`,
    });
    expect(result.success && result.env.DEMO_TENANT_IDS).toEqual(['a'.repeat(24), 'b'.repeat(24)]);
  });

  it('refuses anything that is not an id', () => {
    expect(problemNames({ ...valid, DEMO_TENANT_IDS: 'acme-realty' })).toEqual(['DEMO_TENANT_IDS']);
  });
});

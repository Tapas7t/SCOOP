import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  apiConnectSources,
  assertDeployedApiUrl,
  assertProxyTarget,
  contentSecurityPolicy,
  cspMetaPlugin,
} from './csp';

const PROD_API = 'https://api.scoop-example.com';
// Tests run from the frontend folder (npm test / vitest).
const VERCEL_JSON = resolve(process.cwd(), 'vercel.json');

function directive(policy: string, name: string): string[] {
  const found = policy
    .split(';')
    .map((part) => part.trim().split(/\s+/))
    .find(([key]) => key === name);
  if (found === undefined) throw new Error(`no ${name}`);
  return found.slice(1);
}

/** Anything that would make the policy permissive for convenience. */
function expectStrict(policy: string) {
  expect(policy).not.toMatch(/unsafe-(eval|inline|hashes)|wasm-unsafe-eval/);
  expect(policy).not.toMatch(/(^|\s)\*(\s|;|$)/); // bare *
  expect(policy).not.toMatch(/\*\./); // wildcard hosts like *.example.com
  expect(policy).not.toMatch(/(^|\s)(https?:|wss?:)(\s|;|$)/); // whole schemes
}

describe('content security policy', () => {
  it('allows the API origin over HTTPS and its WebSocket, and nothing else to connect to', () => {
    const policy = contentSecurityPolicy(PROD_API);
    expect(directive(policy, 'connect-src')).toEqual([
      "'self'",
      'https://api.scoop-example.com',
      'wss://api.scoop-example.com',
    ]);
  });

  it('adds the API host for live updates when it differs from the REST origin (C4)', () => {
    const policy = contentSecurityPolicy(
      'https://app.vercel.app',
      'https://scoop-api.onrender.com',
    );
    expect(directive(policy, 'connect-src')).toEqual([
      "'self'",
      'https://app.vercel.app',
      'wss://app.vercel.app',
      'https://scoop-api.onrender.com',
      'wss://scoop-api.onrender.com',
    ]);
    expectStrict(policy);
    // The same origin twice is listed once.
    expect(directive(contentSecurityPolicy(PROD_API, PROD_API), 'connect-src')).toHaveLength(3);
  });

  it('keeps a path or trailing slash in VITE_API_BASE_URL out of the origin', () => {
    expect(apiConnectSources('https://api.scoop-example.com/')).toEqual([
      'https://api.scoop-example.com',
      'wss://api.scoop-example.com',
    ]);
    expect(apiConnectSources('http://localhost:5000')).toEqual([
      'http://localhost:5000',
      'ws://localhost:5000',
    ]);
  });

  it('refuses a non-http(s) API URL', () => {
    expect(() => contentSecurityPolicy('ftp://api.scoop-example.com')).toThrow();
    expect(() => contentSecurityPolicy('not a url')).toThrow();
  });

  it('is strict: own scripts, styles and fonts only; images from self, data: and Unsplash', () => {
    const policy = contentSecurityPolicy(PROD_API);
    expectStrict(policy);
    expect(directive(policy, 'default-src')).toEqual(["'self'"]);
    expect(directive(policy, 'script-src')).toEqual(["'self'"]);
    expect(directive(policy, 'style-src')).toEqual(["'self'"]);
    expect(directive(policy, 'font-src')).toEqual(["'self'"]);
    expect(directive(policy, 'img-src')).toEqual([
      "'self'",
      'data:',
      'https://images.unsplash.com',
    ]);
    for (const name of ['object-src', 'frame-src', 'worker-src']) {
      expect(directive(policy, name)).toEqual(["'none'"]);
    }
    expect(directive(policy, 'base-uri')).toEqual(["'self'"]);
    expect(directive(policy, 'form-action')).toEqual(["'self'"]);
  });

  it('the build plugin puts the policy first in <head>, at build only', () => {
    const plugin = cspMetaPlugin(PROD_API);
    expect(plugin.apply).toBe('build');
    const hook = plugin.transformIndexHtml as { order: string; handler: () => unknown };
    expect(hook.handler()).toEqual([
      {
        tag: 'meta',
        attrs: {
          'http-equiv': 'Content-Security-Policy',
          content: contentSecurityPolicy(PROD_API),
        },
        injectTo: 'head-prepend',
      },
    ]);
  });
});

describe('vercel.json', () => {
  interface Route {
    src?: string;
    dest?: string;
    handle?: string;
    continue?: boolean;
    headers?: Record<string, string>;
    transforms?: {
      type: string;
      op: string;
      target: { key: string };
      args: string;
      env?: string[];
    }[];
  }
  const raw = readFileSync(VERCEL_JSON, 'utf8');
  const config = JSON.parse(raw) as { routes: Route[] } & Record<string, unknown>;
  const all = config.routes.find((route) => route.src === '/(.*)');
  const header = (key: string) => all?.headers?.[key];
  const proxy = config.routes.find((route) => route.src === '/api/(.*)');

  it('uses routes only (Vercel documents routes transforms; no mixing with rewrites)', () => {
    expect(config.rewrites).toBeUndefined();
    expect(config.headers).toBeUndefined();
    expect(config.redirects).toBeUndefined();
  });

  it('sends the security headers on every path', () => {
    expect(all?.continue).toBe(true);
    const csp = header('Content-Security-Policy') ?? '';
    expect(directive(csp, 'frame-ancestors')).toEqual(["'none'"]);
    expect(csp).toContain('upgrade-insecure-requests');
    expectStrict(csp);
    expect(header('X-Frame-Options')).toBe('DENY');
    expect(header('X-Content-Type-Options')).toBe('nosniff');
    expect(header('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(header('Strict-Transport-Security')).toMatch(/^max-age=(\d+); includeSubDomains$/);
    expect(
      Number(/max-age=(\d+)/.exec(header('Strict-Transport-Security') ?? '')?.[1]),
    ).toBeGreaterThanOrEqual(31_536_000);
  });

  it('proxies /api with the origin lock set from a server-side variable, never cached (C1)', () => {
    expect(proxy?.transforms).toEqual([
      {
        type: 'request.headers',
        op: 'set',
        target: { key: 'x-origin-lock' },
        args: '$ORIGIN_LOCK_SECRET',
        env: ['ORIGIN_LOCK_SECRET'],
      },
    ]);
    expect(proxy?.headers?.['x-vercel-enable-rewrite-caching']).toBe('0');
    expect(proxy?.headers?.['Cache-Control']).toBe('no-store');
    // The secret is a server-side variable: never a VITE_ one (those end up in the bundle).
    expect(raw).not.toContain('VITE_ORIGIN');
    // Before the static files and the SPA fallback, so /api is never answered by index.html.
    const order = config.routes.map((route) => route.src ?? route.handle);
    expect(order.indexOf('/api/(.*)')).toBeLessThan(order.indexOf('filesystem'));
    expect(order.indexOf('filesystem')).toBeLessThan(order.indexOf('/((?!assets/).*)'));
  });

  it('names one host only: the API on Render, reached at /api/$1', () => {
    const urls = raw.match(/https?:\/\/[^"\s]+/g) ?? [];
    const hosts = urls.filter((u) => !u.startsWith('https://openapi.vercel.sh/'));
    expect(hosts).toHaveLength(1);
    expect(hosts[0]).toMatch(/^https:\/\/[a-z0-9-]+\.onrender\.com\/api\/\$1$/);
    const realtime = new URL(hosts[0] ?? '').origin;
    expect(() => {
      assertProxyTarget(raw, realtime);
    }).not.toThrow();
    expect(() => {
      assertProxyTarget(raw, 'https://someone-else.onrender.com');
    }).toThrow(/dest/);
  });

  it('sets x-origin-lock from the ORIGIN_LOCK_SECRET variable, never a literal value', () => {
    const proxy = config.routes.find((r) => r.src === '/api/(.*)') as
      { transforms?: unknown[] } | undefined;
    expect(proxy?.transforms).toEqual([
      {
        type: 'request.headers',
        op: 'set',
        target: { key: 'x-origin-lock' },
        args: '$ORIGIN_LOCK_SECRET',
        env: ['ORIGIN_LOCK_SECRET'],
      },
    ]);
    // The only "$" references are Vercel's own: the variable and the path capture.
    expect(raw.match(/\$[A-Za-z0-9_]+/g)?.sort()).toEqual(['$1', '$ORIGIN_LOCK_SECRET', '$schema']);
  });

  it('routes app paths to index.html, but lets a missing asset 404', () => {
    const fallback = config.routes.at(-1);
    expect(fallback?.dest).toBe('/index.html');
    const pattern = new RegExp(`^${fallback?.src ?? ''}$`);
    expect(pattern.test('/leads/123')).toBe(true);
    expect(pattern.test('/assets/missing-chunk.js')).toBe(false);
  });
});

const LOCK_TRANSFORM = {
  type: 'request.headers',
  op: 'set',
  target: { key: 'x-origin-lock' },
  args: '$ORIGIN_LOCK_SECRET',
  env: ['ORIGIN_LOCK_SECRET'],
};

describe('the /api proxy target must be the API host (Vercel build check)', () => {
  const withDest = (dest: string) =>
    JSON.stringify({
      routes: [{ src: '/api/(.*)', dest, transforms: [LOCK_TRANSFORM] }, { handle: 'filesystem' }],
    });

  it('accepts the realtime host + /api/$1', () => {
    expect(() => {
      assertProxyTarget(
        withDest('https://scoop-api.onrender.com/api/$1'),
        'https://scoop-api.onrender.com',
      );
    }).not.toThrow();
  });

  it('refuses another host, another path, a missing or local VITE_REALTIME_URL', () => {
    const cases: [string, string | undefined][] = [
      ['https://someone-else.onrender.com/api/$1', 'https://scoop-api.onrender.com'],
      ['https://scoop-api.onrender.com/$1', 'https://scoop-api.onrender.com'],
      ['https://scoop-api.onrender.com/api/$1', undefined],
      ['http://localhost:5000/api/$1', 'http://localhost:5000'],
    ];
    for (const [dest, realtime] of cases) {
      expect(() => {
        assertProxyTarget(withDest(dest), realtime);
      }, dest).toThrow();
    }
  });

  it('refuses a proxy route that does not set x-origin-lock from ORIGIN_LOCK_SECRET', () => {
    const API = 'https://scoop-api.onrender.com';
    const withTransforms = (transforms: unknown) =>
      JSON.stringify({ routes: [{ src: '/api/(.*)', dest: `${API}/api/$1`, transforms }] });
    const cases: [string, unknown][] = [
      ['missing', undefined],
      [
        'literal value',
        [{ ...LOCK_TRANSFORM, args: 'a-literal-secret-'.padEnd(64, 'x'), env: undefined }],
      ],
      ['no env list', [{ ...LOCK_TRANSFORM, env: undefined }]],
      ['other variable', [{ ...LOCK_TRANSFORM, args: '$OTHER', env: ['OTHER'] }]],
      ['args and env disagree', [{ ...LOCK_TRANSFORM, env: ['OTHER'] }]],
      ['append, not set', [{ ...LOCK_TRANSFORM, op: 'append' }]],
      ['response header', [{ ...LOCK_TRANSFORM, type: 'response.headers' }]],
      ['set twice', [LOCK_TRANSFORM, LOCK_TRANSFORM]],
      [
        'braced reference',
        [{ ...LOCK_TRANSFORM, args: '{ORIGIN_LOCK_SECRET}'.replace('{', '${') }],
      ],
    ];
    for (const [name, transforms] of cases) {
      expect(() => {
        assertProxyTarget(withTransforms(transforms), API);
      }, name).toThrow(/x-origin-lock/);
    }
    expect(() => {
      assertProxyTarget(withTransforms([LOCK_TRANSFORM]), API);
    }).not.toThrow();
  });

  it('has nothing to check without a proxy route (API on its own domain)', () => {
    expect(() => {
      assertProxyTarget(JSON.stringify({ routes: [] }), undefined);
    }).not.toThrow();
  });
});

describe('Vercel builds need a public HTTPS API', () => {
  it('accepts a public https API', () => {
    expect(() => {
      assertDeployedApiUrl(PROD_API);
    }).not.toThrow();
  });

  it('refuses http and local APIs', () => {
    for (const url of [
      'http://api.scoop-example.com',
      'https://localhost:5000',
      'https://api.localhost',
      'https://127.0.0.1:5000',
      'https://[::1]:5000',
    ]) {
      expect(() => {
        assertDeployedApiUrl(url);
      }, url).toThrow(/public https/);
    }
  });
});

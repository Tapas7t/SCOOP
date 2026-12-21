import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  apiConnectSources,
  assertDeployedApiUrl,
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
  interface Header {
    key: string;
    value: string;
  }
  const config = JSON.parse(readFileSync(VERCEL_JSON, 'utf8')) as {
    headers: { source: string; headers: Header[] }[];
    rewrites: { source: string; destination: string }[];
  };
  const all = config.headers.find((rule) => rule.source === '/(.*)');
  const header = (key: string) => all?.headers.find((h) => h.key === key)?.value;

  it('sends the security headers on every path', () => {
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

  it('names no domain (the API origin comes from the build, never hard-coded)', () => {
    const raw = readFileSync(VERCEL_JSON, 'utf8');
    expect(raw).not.toMatch(/https?:\/\/(?!openapi\.vercel\.sh)/);
  });

  it('routes app paths to index.html, but lets a missing asset 404', () => {
    const [rule] = config.rewrites;
    expect(rule?.destination).toBe('/index.html');
    const pattern = new RegExp(`^${rule?.source ?? ''}$`);
    expect(pattern.test('/leads/123')).toBe(true);
    expect(pattern.test('/assets/missing-chunk.js')).toBe(false);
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

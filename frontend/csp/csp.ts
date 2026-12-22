// The web app's Content-Security-Policy, built from what the app actually loads (checked against
// the production bundle): its own scripts, styles, fonts and images; data: images (an inline SVG
// texture); three landing-page avatars from images.unsplash.com; and the API over HTTPS and
// WebSocket. No inline scripts, no eval: Zod probes `Function('')` inside try/catch and falls
// back on its own, so 'unsafe-eval' is not needed. CSV downloads are blob: links that are
// clicked, which CSP doesn't govern.
//
// The API origin is only known at build time (VITE_API_BASE_URL, and in the zero-cost deployment
// VITE_REALTIME_URL for the API host itself: live updates and the cold-start check), and
// vercel.json can't put environment variables into headers, so this policy ships as a <meta> tag
// in index.html. What a <meta> CSP
// can't carry (frame-ancestors) is sent, with upgrade-insecure-requests, as a second CSP header
// from vercel.json. Browsers enforce both: a request must satisfy each policy.
import type { Plugin } from 'vite';

/** Third-party image hosts the app shows (exact hosts, never wildcards). */
export const IMAGE_HOSTS = ['https://images.unsplash.com'] as const;

/** The API origin and its WebSocket twin, from VITE_API_BASE_URL. */
export function apiConnectSources(apiBaseUrl: string): [string, string] {
  const url = new URL(apiBaseUrl);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('VITE_API_BASE_URL must be an http(s) URL');
  }
  const socket = `${url.protocol === 'https:' ? 'wss:' : 'ws:'}//${url.host}`;
  return [url.origin, socket];
}

/**
 * A Vercel build (production or preview) is served over HTTPS, so its API must be HTTPS on a
 * public host: an http:// API would be blocked as mixed content, and would widen the policy to
 * plain http: and ws:. Local and CI builds may still use http://localhost.
 */
export function assertDeployedApiUrl(apiBaseUrl: string, name = 'VITE_API_BASE_URL'): void {
  const url = new URL(apiBaseUrl);
  const host = url.hostname;
  const local =
    host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '[::1]';
  if (url.protocol !== 'https:' || local) {
    throw new Error(`${name} must be a public https:// URL in a Vercel build`);
  }
}

interface VercelTransform {
  type?: string;
  op?: string;
  target?: { key?: unknown };
  args?: unknown;
  env?: unknown;
}

interface VercelRoute {
  src?: string;
  dest?: string;
  transforms?: VercelTransform[];
}

/** The header the API's origin lock reads, and the Vercel variable that fills it. */
export const ORIGIN_LOCK_HEADER = 'x-origin-lock';
export const ORIGIN_LOCK_ENV = 'ORIGIN_LOCK_SECRET';

/**
 * The /api route must set x-origin-lock from the ORIGIN_LOCK_SECRET variable, resolved by Vercel
 * at request time: `args` is exactly "$ORIGIN_LOCK_SECRET" and `env` lists that name. Anything
 * else (a literal value, another variable, a missing `env`) would either expose a secret in the
 * repository or send the API a value it refuses.
 */
function assertOriginLockTransform(proxy: VercelRoute): void {
  const transforms = (proxy.transforms ?? []).filter(
    (t) =>
      t.type === 'request.headers' &&
      typeof t.target?.key === 'string' &&
      t.target.key.toLowerCase() === ORIGIN_LOCK_HEADER,
  );
  const [lock] = transforms;
  const ok =
    transforms.length === 1 &&
    lock?.op === 'set' &&
    lock.args === `$${ORIGIN_LOCK_ENV}` &&
    Array.isArray(lock.env) &&
    lock.env.length === 1 &&
    lock.env[0] === ORIGIN_LOCK_ENV;
  if (!ok) {
    throw new Error(
      `vercel.json: the /api/(.*) route must set ${ORIGIN_LOCK_HEADER} once, with op "set", ` +
        `args "$${ORIGIN_LOCK_ENV}" and env ["${ORIGIN_LOCK_ENV}"]`,
    );
  }
}

/**
 * The zero-cost deployment proxies /api/* from the web app's origin to the API host (C1). Its
 * target is written in vercel.json (Vercel can't read it from a variable), so a Vercel build
 * checks it: it must be exactly the API host the app talks to for live updates and the
 * cold-start check (VITE_REALTIME_URL). This also stops a build that still has the placeholder.
 */
export function assertProxyTarget(vercelJson: string, realtimeUrl: string | undefined): void {
  const config = JSON.parse(vercelJson) as { routes?: VercelRoute[] };
  const proxy = (config.routes ?? []).find((route) => route.src === '/api/(.*)');
  if (proxy === undefined) return; // no proxy: the API has its own domain
  if (realtimeUrl === undefined) {
    throw new Error('vercel.json proxies /api: set VITE_REALTIME_URL to the API host');
  }
  assertDeployedApiUrl(realtimeUrl, 'VITE_REALTIME_URL');
  const target = new URL((proxy.dest ?? '').replace('$1', ''));
  if (target.origin !== new URL(realtimeUrl).origin || target.pathname !== '/api/') {
    throw new Error(
      'vercel.json: the /api/(.*) route must point at VITE_REALTIME_URL + /api/$1 (edit its dest)',
    );
  }
  assertOriginLockTransform(proxy);
}

export function contentSecurityPolicy(apiBaseUrl: string, realtimeUrl = apiBaseUrl): string {
  const connect = [
    ...new Set([...apiConnectSources(apiBaseUrl), ...apiConnectSources(realtimeUrl)]),
  ];
  const directives: [string, ...string[]][] = [
    ['default-src', "'self'"],
    ['script-src', "'self'"],
    ['style-src', "'self'"],
    ['img-src', "'self'", 'data:', ...IMAGE_HOSTS],
    ['font-src', "'self'"],
    ['connect-src', "'self'", ...connect],
    ['manifest-src', "'self'"],
    ['worker-src', "'none'"],
    ['frame-src', "'none'"],
    ['object-src', "'none'"],
    ['base-uri', "'self'"],
    ['form-action', "'self'"],
  ];
  return directives.map((parts) => parts.join(' ')).join('; ');
}

/** Puts the policy first in <head> of the built index.html (build only: dev needs HMR). */
export function cspMetaPlugin(apiBaseUrl: string, realtimeUrl?: string): Plugin {
  const content = contentSecurityPolicy(apiBaseUrl, realtimeUrl);
  return {
    name: 'scoop-csp-meta',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: () => [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content },
          injectTo: 'head-prepend',
        },
      ],
    },
  };
}

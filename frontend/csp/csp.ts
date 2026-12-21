// The web app's Content-Security-Policy, built from what the app actually loads (checked against
// the production bundle): its own scripts, styles, fonts and images; data: images (an inline SVG
// texture); three landing-page avatars from images.unsplash.com; and the API over HTTPS and
// WebSocket. No inline scripts, no eval: Zod probes `Function('')` inside try/catch and falls
// back on its own, so 'unsafe-eval' is not needed. CSV downloads are blob: links that are
// clicked, which CSP doesn't govern.
//
// The API origin is only known at build time (VITE_API_BASE_URL), and vercel.json can't read
// environment variables, so this policy ships as a <meta> tag in index.html. What a <meta> CSP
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
export function assertDeployedApiUrl(apiBaseUrl: string): void {
  const url = new URL(apiBaseUrl);
  const host = url.hostname;
  const local =
    host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '[::1]';
  if (url.protocol !== 'https:' || local) {
    throw new Error('VITE_API_BASE_URL must be a public https:// URL in a Vercel build');
  }
}

export function contentSecurityPolicy(apiBaseUrl: string): string {
  const directives: [string, ...string[]][] = [
    ['default-src', "'self'"],
    ['script-src', "'self'"],
    ['style-src', "'self'"],
    ['img-src', "'self'", 'data:', ...IMAGE_HOSTS],
    ['font-src', "'self'"],
    ['connect-src', "'self'", ...apiConnectSources(apiBaseUrl)],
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
export function cspMetaPlugin(apiBaseUrl: string): Plugin {
  const content = contentSecurityPolicy(apiBaseUrl);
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

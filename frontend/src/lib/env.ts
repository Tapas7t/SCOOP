// Runtime-validated Vite env. Only names are reported on failure; VITE_* values are public anyway.
import { z } from 'zod';

const httpUrl = z
  .url({ protocol: /^https?$/, error: 'must be an http(s) URL' })
  .transform((url) => url.replace(/\/+$/, ''));

const envSchema = z.object({
  VITE_API_BASE_URL: httpUrl,
  // Zero-cost deployment (docs/PHASE_3_ZERO_COST_DEPLOYMENT_PLAN.md): REST goes through the web
  // app's own origin (VITE_API_BASE_URL), while live updates and the cold-start check go to the
  // API host directly. Unset: both use VITE_API_BASE_URL, and there is no cold-start gate.
  VITE_REALTIME_URL: httpUrl.optional(),
});

/** Exported for tests. */
export function apiBaseUrlFor(
  config: { VITE_API_BASE_URL: string; VITE_REALTIME_URL?: string | undefined },
  pageOrigin: string,
): string {
  return config.VITE_REALTIME_URL === undefined ? config.VITE_API_BASE_URL : pageOrigin;
}

const parsed = envSchema.safeParse(import.meta.env);
if (!parsed.success) {
  const names = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
  throw new Error(`Invalid frontend environment (${names}). Copy .env.example to .env.`);
}

const realtimeUrl = parsed.data.VITE_REALTIME_URL;

export const env = {
  /**
   * e.g. http://localhost:5000 (no trailing slash). In the zero-cost deployment: the address the
   * app was opened at, not the one it was built with. The site answers on several addresses, each
   * passing /api on to the API. Calling another one is a cross-site request, for which the browser
   * drops the SameSite=Strict session cookies: signing in worked, and a reload signed out again.
   */
  apiBaseUrl: apiBaseUrlFor(parsed.data, window.location.origin),
  /** Socket.IO's origin: the API host itself (no trailing slash). */
  realtimeUrl: realtimeUrl ?? parsed.data.VITE_API_BASE_URL,
  /** The API host's readiness check, for the cold-start gate; null = no gate. */
  readyUrl: realtimeUrl === undefined ? null : `${realtimeUrl}/ready`,
} as const;

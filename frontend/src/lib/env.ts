// Runtime-validated Vite env. Only names are reported on failure; VITE_* values are public anyway.
import { z } from 'zod';

const envSchema = z.object({
  VITE_API_BASE_URL: z
    .url({ protocol: /^https?$/, error: 'must be an http(s) URL' })
    .transform((url) => url.replace(/\/+$/, '')),
});

const parsed = envSchema.safeParse(import.meta.env);
if (!parsed.success) {
  const names = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
  throw new Error(`Invalid frontend environment (${names}). Copy .env.example to .env.`);
}

export const env = {
  /** e.g. http://localhost:5000 (no trailing slash) */
  apiBaseUrl: parsed.data.VITE_API_BASE_URL,
} as const;

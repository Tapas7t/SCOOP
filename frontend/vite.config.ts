/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

function isHttpUrl(value: string | undefined): boolean {
  if (value === undefined) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export default defineConfig(({ command, mode }) => {
  // Fail the build early (blueprint §8: VITE_* validated at build time). src/lib/env.ts
  // validates again at runtime with Zod.
  if (command === 'build') {
    const env = loadEnv(mode, process.cwd(), 'VITE_');
    if (!isHttpUrl(env.VITE_API_BASE_URL)) {
      throw new Error('VITE_API_BASE_URL must be set to an http(s) URL (see .env.example)');
    }
  }

  return {
    plugins: [react(), tailwindcss()],
    server: {
      // Loopback only (http://localhost:5173, matching CLIENT_URL / CORS_ORIGINS): several 2026
      // Vite dev-server advisories need the server exposed on the network. Never use --host.
      host: 'localhost',
      port: 5173,
      strictPort: true,
    },
    preview: {
      host: 'localhost',
      port: 4173,
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      env: { VITE_API_BASE_URL: 'http://api.test' },
    },
  };
});

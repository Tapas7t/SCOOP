/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { readFileSync } from 'node:fs';
import { assertDeployedApiUrl, assertProxyTarget, cspMetaPlugin } from './csp/csp';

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
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const apiBaseUrl = env.VITE_API_BASE_URL;
  const realtimeUrl = env.VITE_REALTIME_URL;
  if (command === 'build' && (apiBaseUrl === undefined || !isHttpUrl(apiBaseUrl))) {
    throw new Error('VITE_API_BASE_URL must be set to an http(s) URL (see .env.example)');
  }
  // Vercel sets VERCEL=1 in every build it runs (production and preview).
  if (command === 'build' && realtimeUrl !== undefined && !isHttpUrl(realtimeUrl)) {
    throw new Error('VITE_REALTIME_URL must be an http(s) URL when set (see .env.example)');
  }
  if (command === 'build' && process.env.VERCEL === '1' && apiBaseUrl !== undefined) {
    assertDeployedApiUrl(apiBaseUrl);
    // The /api proxy in vercel.json must target the API host this build talks to (C1).
    assertProxyTarget(readFileSync('vercel.json', 'utf8'), realtimeUrl);
  }

  return {
    // The CSP <meta> (build only) allows exactly this API origin: see csp/csp.ts.
    plugins: [
      react(),
      tailwindcss(),
      ...(command === 'build' && apiBaseUrl !== undefined
        ? [cspMetaPlugin(apiBaseUrl, realtimeUrl)]
        : []),
    ],
    build: {
      // Fonts always ship as files, never inlined as data: URIs, so the CSP keeps
      // font-src 'self' (csp/csp.ts). Other small assets keep Vite's default inlining.
      assetsInlineLimit: (filePath) => (/\.(woff2?|ttf|otf)$/i.test(filePath) ? false : undefined),
      rolldownOptions: {
        output: {
          // Routes are lazy-loaded (App.tsx). Libraries get chunks of their own so the entry
          // stays small and they stay cached across app releases. Socket.io is reached only from
          // the signed-in layouts (lazy routes), so the login page never downloads it.
          codeSplitting: {
            groups: [
              {
                name: 'react',
                test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                priority: 30,
              },
              { name: 'router', test: /node_modules[\\/](react-router)[\\/]/, priority: 25 },
              { name: 'query', test: /node_modules[\\/]@tanstack[\\/]/, priority: 25 },
              {
                name: 'forms',
                test: /node_modules[\\/](zod|react-hook-form|@hookform)[\\/]/,
                priority: 25,
              },
              {
                name: 'socket',
                test: /node_modules[\\/](socket\.io-client|socket\.io-parser|engine\.io-client|engine\.io-parser|@socket\.io)[\\/]/,
                priority: 25,
              },
              // The world's phone number formats: only the forms with a phone field load it.
              { name: 'phone-data', test: /node_modules[\\/]libphonenumber-js[\\/]/, priority: 25 },
              { name: 'vendor', test: /node_modules[\\/]/, priority: 10 },
            ],
          },
        },
      },
    },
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
      // Page tests take 1-2 s alone, but over Vitest's default 5 s when every CPU core runs a
      // jsdom worker. This limit only catches a test that hangs; assertions wait as before.
      testTimeout: 20_000,
    },
  };
});

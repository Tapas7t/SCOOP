/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    // Loopback only (http://localhost:5173, matching CLIENT_URL / CORS_ORIGINS): several 2026 Vite
    // dev-server advisories need the server exposed on the network. Never use --host or 0.0.0.0.
    host: 'localhost',
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: 'localhost',
    port: 4173,
  },
  test: {
    environment: 'node',
  },
});

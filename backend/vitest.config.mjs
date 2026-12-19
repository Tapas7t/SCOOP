// Each test file starts its own one-node MongoDB replica set (src/test/memoryMongo.ts), which
// takes a few seconds when every file starts one at once.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { hookTimeout: 60_000 },
});

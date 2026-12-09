// Placeholder entry point for Step 0.1 (tooling only).
// Step 0.2 replaces this with the blueprint layout: config/env.ts (Zod), config/db.ts, app.ts, server.ts.
import express from 'express';

const app = express();
const port = Number(process.env.PORT ?? 5000);

app.listen(port, (error?: Error) => {
  if (error) {
    console.error('Failed to start Scoop API:', error.message);
    process.exit(1);
  }
  console.log(`Scoop API listening on port ${String(port)}`);
});

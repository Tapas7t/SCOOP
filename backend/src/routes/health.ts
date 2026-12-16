// Liveness and readiness, mounted before the /api rate limiter and without auth.
import { Router } from 'express';
import { errorBody } from '../utils/AppError.js';

export const healthRouter = Router();

/** Liveness: the process is up. No database call. */
healthRouter.get('/health', (_req, res) => {
  res.status(200).json({ success: true, data: { status: 'ok' } });
});

/** Readiness: 503 until the database connection step (Step 0.4) wires in the Mongo check. */
healthRouter.get('/ready', (_req, res) => {
  // TODO(db step): return 200 when mongoose.connection.readyState === 1.
  res.status(503).json(errorBody('SERVICE_UNAVAILABLE', 'Database not connected'));
});

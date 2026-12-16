// Liveness and readiness, mounted before the /api rate limiter and without auth.
import { Router } from 'express';
import { errorBody } from '../utils/AppError.js';

export function createHealthRouter(deps: { isDatabaseReady: () => boolean }): Router {
  const router = Router();

  /** Liveness: the process is up. No database call. */
  router.get('/health', (_req, res) => {
    res.status(200).json({ success: true, data: { status: 'ok' } });
  });

  /** Readiness: 200 only while the MongoDB connection is ready, 503 otherwise. */
  router.get('/ready', (_req, res) => {
    if (deps.isDatabaseReady()) {
      res.status(200).json({ success: true, data: { status: 'ready' } });
    } else {
      res.status(503).json(errorBody('SERVICE_UNAVAILABLE', 'Database not connected'));
    }
  });

  return router;
}

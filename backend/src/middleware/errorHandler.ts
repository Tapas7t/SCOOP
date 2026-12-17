import type { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError, errorBody } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

/** Unmatched routes → 404 NOT_FOUND in the blueprint shape. */
export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json(errorBody('NOT_FOUND', 'Resource not found'));
};

interface HttpErrorLike {
  type?: unknown;
  status?: unknown;
  expose?: unknown;
}

/** Central error handler: always last. Produces { success: false, error: { code, message, fields? } }. */
export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json(errorBody(err.code, err.message, err.fields, err.details));
    return;
  }

  // Errors raised by express.json() / body-parser.
  const httpErr = (typeof err === 'object' && err !== null ? err : {}) as HttpErrorLike;
  if (httpErr.type === 'entity.too.large') {
    res.status(413).json(errorBody('PAYLOAD_TOO_LARGE', 'Request body is too large'));
    return;
  }
  if (httpErr.type === 'entity.parse.failed') {
    res.status(400).json(errorBody('INVALID_REQUEST', 'Request body is not valid JSON'));
    return;
  }
  if (typeof httpErr.status === 'number' && httpErr.status >= 400 && httpErr.status < 500) {
    res.status(400).json(errorBody('INVALID_REQUEST', 'Invalid request'));
    return;
  }

  // Unexpected: log without request data. The message line is dropped outside development
  // because driver errors (e.g. duplicate keys) can quote user data such as emails or phones.
  const error = err instanceof Error ? err : new Error('Non-Error value thrown');
  const includeMessage = process.env.NODE_ENV === 'development';
  logger.error('Unhandled error', {
    requestId: req.id,
    errorName: error.name,
    ...(includeMessage ? { errorMessage: error.message } : {}),
    stack: error.stack
      ?.split('\n')
      .slice(includeMessage ? 0 : 1)
      .join('\n'),
  });
  res.status(500).json(errorBody('INTERNAL_ERROR', 'Something went wrong'));
};

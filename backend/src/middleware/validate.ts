// Zod request validation. Parsed (trimmed, defaulted) values replace the raw ones, so handlers
// only ever see validated data. Failures → 400 VALIDATION_ERROR with per-field messages
// (messages only; submitted values are never echoed back).
import type { RequestHandler } from 'express';
import type { z } from 'zod';
import { AppError, type FieldErrors } from '../utils/AppError.js';

interface Schemas {
  body?: z.ZodType;
  query?: z.ZodType;
  params?: z.ZodType;
}

function collect(fields: FieldErrors, error: z.ZodError, prefix: string | null): void {
  for (const issue of error.issues) {
    const path = issue.path.map(String).join('.');
    const key = [prefix, path].filter((part) => part !== null && part !== '').join('.') || 'body';
    (fields[key] ??= []).push(issue.message);
  }
}

export function validate(schemas: Schemas): RequestHandler {
  return (req, _res, next) => {
    const fields: FieldErrors = {};

    if (schemas.params) {
      const result = schemas.params.safeParse(req.params);
      if (result.success) Object.assign(req.params, result.data);
      else collect(fields, result.error, 'params');
    }
    if (schemas.query) {
      const result = schemas.query.safeParse(req.query);
      if (result.success) {
        // Express 5: req.query is a getter, so redefine it with the parsed value.
        Object.defineProperty(req, 'query', {
          value: result.data,
          writable: true,
          configurable: true,
          enumerable: true,
        });
      } else {
        collect(fields, result.error, 'query');
      }
    }
    if (schemas.body) {
      const result = schemas.body.safeParse(req.body ?? {});
      if (result.success) req.body = result.data;
      else collect(fields, result.error, null);
    }

    if (Object.keys(fields).length > 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed', fields);
    }
    next();
  };
}

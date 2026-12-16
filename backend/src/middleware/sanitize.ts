// NoSQL-injection sanitising, written in-house because express-mongo-sanitize (2.2.0, Express 4
// middleware) assigns to req.query, which is a getter-only property in Express 5 and throws.
//
// Removes keys that start with "$" (Mongo operators) or contain "." (dotted paths), plus
// prototype-pollution keys, at any depth of req.body and req.query.
// Route params are not covered here: they are filled in later by the router, their keys come
// from our own route definitions, and their values are plain strings.
import type { RequestHandler } from 'express';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isUnsafeKey(key: string): boolean {
  return key.startsWith('$') || key.includes('.') || FORBIDDEN_KEYS.has(key);
}

/** Returns a sanitised deep copy; primitives are returned as-is. */
export function sanitizeValue(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (depth > 20) return undefined; // Pathologically deep input: drop it.
  if (Array.isArray(value)) return value.map((item) => sanitizeValue(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    if (!isUnsafeKey(key)) out[key] = sanitizeValue(inner, depth + 1);
  }
  return out;
}

export function mongoSanitize(): RequestHandler {
  return (req, _res, next) => {
    if (req.body !== undefined) req.body = sanitizeValue(req.body);
    // Express 5 defines req.query as a prototype getter that re-parses on each access, so
    // mutating it in place doesn't stick. Shadow it with an own property holding the clean copy.
    Object.defineProperty(req, 'query', {
      value: sanitizeValue(req.query),
      writable: true,
      configurable: true,
      enumerable: true,
    });
    next();
  };
}

// Turns anything thrown by axios into the API's { code, message, fields } shape.
import { isAxiosError } from 'axios';
import type { FieldErrors } from './types';

export interface ApiError {
  /** HTTP status, or null when the server could not be reached. */
  status: number | null;
  code: string;
  message: string;
  fields?: FieldErrors;
  /** Extra data some errors carry, e.g. { existingLeadId } on DUPLICATE_LEAD. */
  details?: Record<string, unknown>;
}

export function apiErrorCode(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null || !('error' in body)) return undefined;
  const error = body.error;
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  const code = error.code;
  return typeof code === 'string' ? code : undefined;
}

export function toApiError(error: unknown): ApiError {
  if (isAxiosError(error)) {
    const response = error.response;
    if (response === undefined) {
      return {
        status: null,
        code: 'NETWORK_ERROR',
        message: "Can't reach the server. Check your connection and try again.",
      };
    }
    const body = response.data as Partial<{ error: Partial<ApiError> }> | undefined;
    const code = apiErrorCode(response.data);
    if (code !== undefined) {
      return {
        status: response.status,
        code,
        message:
          typeof body?.error?.message === 'string' ? body.error.message : 'Something went wrong',
        ...(body?.error?.fields ? { fields: body.error.fields } : {}),
        ...(body?.error?.details ? { details: body.error.details } : {}),
      };
    }
    return { status: response.status, code: 'UNKNOWN', message: 'Something went wrong' };
  }
  return { status: null, code: 'UNKNOWN', message: 'Something went wrong' };
}

/**
 * Whether the API itself refused the session: a 401 of its own, or a suspended business. Anything
 * else (a lost connection, a server error, too many requests, a 403 or 404 from the proxy or the
 * origin lock) says nothing about the session: it may still be valid, so nobody is signed out.
 */
export function isSessionRefused(error: unknown): boolean {
  if (!isAxiosError(error)) return false;
  const code = apiErrorCode(error.response?.data);
  return (error.response?.status === 401 && code !== undefined) || code === 'TENANT_SUSPENDED';
}

/** Used when a 429 carries no usable Retry-After. */
const DEFAULT_RATE_LIMIT_WAIT_MS = 5_000;

/**
 * For a 429 RATE_LIMIT_EXCEEDED: how long the server asks us to wait (its Retry-After, in ms).
 * null for any other error. A rate-limited request says nothing about the session: callers
 * must not treat it as expired.
 */
export function rateLimitDelayMs(error: unknown): number | null {
  if (!isAxiosError(error) || error.response?.status !== 429) return null;
  const headers = error.response.headers as Record<string, unknown> | undefined;
  const seconds = Number(headers?.['retry-after']);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : DEFAULT_RATE_LIMIT_WAIT_MS;
}

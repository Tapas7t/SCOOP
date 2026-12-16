// Error codes from the blueprint master list (Section 5) plus the PRD additions (Section 7)
// and three transport-level codes this skeleton needs.
export const ERROR_CODES = [
  // Blueprint
  'VALIDATION_ERROR',
  'INVALID_REQUEST',
  'CONFIRM_TEXT_MISMATCH',
  'UNAUTHORIZED',
  'TOKEN_EXPIRED',
  'TOKEN_INVALID',
  'REFRESH_TOKEN_INVALID',
  'FORBIDDEN',
  'CANNOT_SELF_DEMOTE',
  'NOT_FOUND',
  'CONFLICT',
  'RATE_LIMIT_EXCEEDED',
  'INTERNAL_ERROR',
  // PRD
  'IMPORT_INVALID_FILE',
  'LOST_REASON_REQUIRED',
  'WON_VALUE_REQUIRED',
  'INVALID_STATUS_TRANSITION',
  'TENANT_SUSPENDED',
  'DUPLICATE_LEAD',
  'NO_ELIGIBLE_AGENT',
  'ACCOUNT_LOCKED',
  // Auth: wrong email or password (one generic code, so emails can't be enumerated)
  'INVALID_CREDENTIALS',
  // Skeleton (transport level)
  'PAYLOAD_TOO_LARGE',
  'SERVICE_UNAVAILABLE',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export type FieldErrors = Record<string, string[]>;

/** An expected error that maps directly to the blueprint error response shape. */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly fields: FieldErrors | undefined;

  constructor(statusCode: number, code: ErrorCode, message: string, fields?: FieldErrors) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.fields = fields;
  }
}

export interface ErrorBody {
  success: false;
  error: { code: ErrorCode; message: string; fields?: FieldErrors };
}

export function errorBody(code: ErrorCode, message: string, fields?: FieldErrors): ErrorBody {
  return { success: false, error: fields ? { code, message, fields } : { code, message } };
}

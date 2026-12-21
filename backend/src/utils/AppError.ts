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
  // Leads: a note can be changed only by its author in the first 15 minutes (admins can delete)
  'NOTE_LOCKED',
  'ACCOUNT_LOCKED',
  // Platform owner has no authenticator set up yet (PRD §8: TOTP MFA is required)
  'MFA_SETUP_REQUIRED',
  // Auth: wrong email or password (one generic code, so emails can't be enumerated)
  'INVALID_CREDENTIALS',
  // Self-serve signup (AUTH-10). Only returned after a correct password, so they reveal nothing
  // to someone who doesn't know it.
  'EMAIL_NOT_VERIFIED',
  'TENANT_PENDING',
  'TENANT_REJECTED',
  'SIGNUP_CLOSED',
  // TEAM-6: a member created with a temporary password must set their own first
  'PASSWORD_CHANGE_REQUIRED',
  // Public demo businesses (zero-cost deployment, C8): an action demo accounts may not take,
  // and the demo's lead and import caps
  'DEMO_RESTRICTED',
  'DEMO_LIMIT',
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
  /** Extra machine-readable data, e.g. { existingLeadId } on DUPLICATE_LEAD. Never personal data. */
  readonly details: Record<string, unknown> | undefined;

  constructor(
    statusCode: number,
    code: ErrorCode,
    message: string,
    fields?: FieldErrors,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.fields = fields;
    this.details = details;
  }
}

export interface ErrorBody {
  success: false;
  error: {
    code: ErrorCode;
    message: string;
    fields?: FieldErrors;
    details?: Record<string, unknown>;
  };
}

export function errorBody(
  code: ErrorCode,
  message: string,
  fields?: FieldErrors,
  details?: Record<string, unknown>,
): ErrorBody {
  return {
    success: false,
    error: { code, message, ...(fields ? { fields } : {}), ...(details ? { details } : {}) },
  };
}

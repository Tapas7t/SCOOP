import type { ApiError } from '../../lib/api/errors';

/** User-facing text for login failures (tenant and platform). */
export function loginErrorMessage(error: ApiError): string {
  switch (error.code) {
    case 'INVALID_CREDENTIALS':
      return 'Incorrect email, phone number or password.';
    case 'TENANT_REJECTED':
      return "This business wasn't approved. Check your email for the details, or reply to it if you think it's a mistake.";
    case 'ACCOUNT_LOCKED':
      return 'Too many failed attempts. For your security this account is locked for 15 minutes. Try again later, or reset your password.';
    case 'TENANT_SUSPENDED':
      return 'This business account is suspended. Contact support.';
    case 'RATE_LIMIT_EXCEEDED':
      return 'Too many attempts from this device. Wait a minute and try again.';
    default:
      return error.message;
  }
}

/** User-facing text when asking for a new verification link fails. */
export function resendErrorMessage(error: ApiError): string {
  // The server allows a few of these per network per hour, not per minute.
  return error.code === 'RATE_LIMIT_EXCEEDED'
    ? 'Too many requests from this network. Try again in an hour.'
    : error.message;
}

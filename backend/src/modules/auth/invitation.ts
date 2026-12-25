// The state of a person's latest invitation, kept on the user (User.invitation) so it can still
// be explained after the Invite document is gone (used, replaced, or removed by its TTL index).
// The token's hash lives only on the Invite; the history of attempts is in the audit log.
import { MailDeliveryError } from '../../services/mailer.js';
import type { UserStatus } from '../users/user.roles.js';
import type { InviteFailure } from '../users/user.model.js';

export const INVITATION_STATUSES = [
  'not_sent', // created, but no send is confirmed (e.g. the server stopped in between)
  'pending', // the email service took the message; waiting for the person
  'failed', // the last attempt to send it failed
  'expired', // sent, but the link ran out
  'accepted',
  'cancelled', // the account was deactivated before it was accepted
] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

export interface InvitationView {
  status: InvitationStatus;
  /** When the current link was made. */
  createdAt: Date | null;
  /** When the email service accepted the message: not proof that it reached the inbox. */
  sentAt: Date | null;
  expiresAt: Date | null;
  acceptedAt: Date | null;
  failureReason: InviteFailure | null;
}

export interface InvitationRecord {
  attemptAt?: Date | null | undefined;
  sentAt?: Date | null | undefined;
  expiresAt?: Date | null | undefined;
  acceptedAt?: Date | null | undefined;
  failureReason?: InviteFailure | null | undefined;
}

/** What the audit log says about invitations made before User.invitation existed. */
export interface LegacyInvitation {
  createdAt: Date;
  emailSent: boolean;
  expiresAt: Date;
}

/** A few fixed reasons, safe to store and show: never the provider's own text. */
export function inviteFailureReason(error: unknown): InviteFailure {
  if (!(error instanceof MailDeliveryError)) return 'unknown';
  switch (error.failure.code) {
    case 'EAUTH':
      return 'service_refused';
    case 'ERATELIMIT':
      return 'service_busy';
    case 'EREJECTED':
    case 'EENVELOPE':
    case 'EMESSAGE':
      return 'message_refused';
    case 'ETIMEDOUT':
      return 'timeout';
    case 'ECONNECTION':
    case 'ESOCKET':
    case 'EDNS':
      return 'unreachable';
    default:
      return 'unknown';
  }
}

/** null: this person was never invited (they signed up, or got a temporary password). */
export function describeInvitation(
  user: { status: UserStatus; invitation?: InvitationRecord | null | undefined },
  legacy?: LegacyInvitation,
  now = new Date(),
): InvitationView | null {
  const record = user.invitation;
  const made: InvitationRecord | null = record?.attemptAt
    ? record
    : legacy
      ? {
          attemptAt: legacy.createdAt,
          sentAt: legacy.emailSent ? legacy.createdAt : null,
          expiresAt: legacy.expiresAt,
          failureReason: legacy.emailSent ? null : 'unknown',
        }
      : null;
  const view = (status: InvitationStatus): InvitationView => ({
    status,
    createdAt: made?.attemptAt ?? null,
    sentAt: made?.sentAt ?? null,
    expiresAt: made?.expiresAt ?? null,
    acceptedAt: record?.acceptedAt ?? null,
    failureReason: status === 'failed' ? (made?.failureReason ?? 'unknown') : null,
  });

  if (record?.acceptedAt) return view('accepted');
  if (user.status === 'active') return made ? view('accepted') : null;
  if (user.status === 'deactivated') return record?.attemptAt ? view('cancelled') : null;
  if (made?.failureReason) return view('failed');
  if (!made?.sentAt) return view('not_sent');
  return view(made.expiresAt && made.expiresAt <= now ? 'expired' : 'pending');
}

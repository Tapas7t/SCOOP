// Words and colours for account and invitation status (backend: modules/auth/invitation.ts).
import type { Invitation, InvitationStatus, TenantAdmin } from './types';

type Tone = 'green' | 'amber' | 'red' | 'slate' | 'blue';

export const ACCOUNT_LABELS: Record<TenantAdmin['status'], string> = {
  invited: 'Not joined yet',
  active: 'Active',
  deactivated: 'Deactivated',
};
export const ACCOUNT_TONE: Record<TenantAdmin['status'], Tone> = {
  invited: 'amber',
  active: 'green',
  deactivated: 'slate',
};

export const INVITATION_LABELS: Record<InvitationStatus, string> = {
  not_sent: 'Invite not sent',
  pending: 'Invite sent',
  failed: 'Invite failed',
  expired: 'Invite expired',
  accepted: 'Invite accepted',
  cancelled: 'Invite cancelled',
};
export const INVITATION_TONE: Record<InvitationStatus, Tone> = {
  not_sent: 'amber',
  pending: 'blue',
  failed: 'red',
  expired: 'amber',
  accepted: 'green',
  cancelled: 'slate',
};

export function failureText(reason: Invitation['failureReason'] | undefined): string {
  switch (reason) {
    case 'service_refused':
      return 'The email service refused the request. Check its API key and sender address.';
    case 'service_busy':
      return 'The email service is over its sending limit. Try again later.';
    case 'message_refused':
      return 'The email service refused this message. Check the email address.';
    case 'timeout':
      return "The email service didn't answer in time, so the email may still arrive.";
    case 'unreachable':
      return "The email service couldn't be reached. Try again in a minute.";
    default:
      return 'The email could not be sent.';
  }
}

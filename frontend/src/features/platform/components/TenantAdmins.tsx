// The admins of one business: who they are, whether they can sign in (account status) and,
// separately, what happened to their invitation. An admin who hasn't joined can be sent a new one.
import { useState } from 'react';
import { MailIcon } from '../../../components/icons';
import { Alert } from '../../../components/ui/Alert';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { toApiError } from '../../../lib/api/errors';
import { formatDateTime } from '../../../lib/format';
import {
  ACCOUNT_LABELS,
  ACCOUNT_TONE,
  failureText,
  INVITATION_LABELS,
  INVITATION_TONE,
} from '../invitations';
import { useResendInvite } from '../queries';
import type { Invitation, TenantAdmin, TenantListItem } from '../types';

export function InvitationBadge({ invitation }: { invitation: Invitation }) {
  return (
    <Badge tone={INVITATION_TONE[invitation.status]}>{INVITATION_LABELS[invitation.status]}</Badge>
  );
}

function invitationDetail(invitation: Invitation): string {
  const { status, sentAt, expiresAt, acceptedAt, failureReason } = invitation;
  switch (status) {
    case 'pending':
      return `Sent ${formatDateTime(sentAt)}. The link works until ${formatDateTime(expiresAt)}.`;
    case 'expired':
      return `Sent ${formatDateTime(sentAt)}. The link expired ${formatDateTime(expiresAt)}.`;
    case 'failed':
      return failureText(failureReason);
    case 'not_sent':
      return "There's no record that the email was sent. Send it again.";
    case 'accepted':
      return acceptedAt ? `Accepted ${formatDateTime(acceptedAt)}.` : 'Accepted.';
    case 'cancelled':
      return 'The account was deactivated before the invite was accepted.';
  }
}

interface Notice {
  tone: 'success' | 'warning' | 'error';
  text: string;
}

function AdminRow({ tenant, admin }: { tenant: TenantListItem; admin: TenantAdmin }) {
  const resend = useResendInvite();
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const canResend = admin.status === 'invited' && tenant.status === 'active';

  const send = async () => {
    setNotice(null);
    try {
      const result = await resend.mutateAsync({ tenantId: tenant.id, userId: admin.id });
      const to = result.admin.email;
      setNotice(
        result.inviteEmailSent
          ? {
              tone: 'success',
              text: `New invite sent to ${to}. Any earlier link no longer works.${
                result.auditRecorded === false
                  ? ' The delivery could not be added to the audit log.'
                  : ''
              }`,
            }
          : {
              tone: 'warning',
              text: `The invite to ${to} was not sent. ${failureText(result.admin.invitation?.failureReason)}`,
            },
      );
    } catch (error) {
      const apiError = toApiError(error);
      setNotice({
        tone: 'error',
        // No answer, or a gateway gave up waiting for one (502-504).
        text:
          apiError.status === null || apiError.status > 500
            ? 'No answer from the server, so the invite may have been sent. Check its status before trying again.'
            : apiError.message,
      });
    } finally {
      setConfirming(false);
    }
  };

  return (
    <li className="space-y-2.5 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0 text-sm">
        <p className="font-medium text-gray-900">{admin.name}</p>
        <p className="flex items-center gap-1.5 text-xs text-gray-600">
          <MailIcon className="size-3.5 shrink-0" />
          <span className="min-w-0 break-all">{admin.email ?? 'No email address'}</span>
        </p>
      </div>
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-xs">
        <dt className="text-gray-500">Account</dt>
        <dd>
          <Badge tone={ACCOUNT_TONE[admin.status]}>{ACCOUNT_LABELS[admin.status]}</Badge>
        </dd>
        <dt className="text-gray-500">Invitation</dt>
        <dd>
          {admin.invitation ? (
            <InvitationBadge invitation={admin.invitation} />
          ) : (
            <span className="text-gray-600">No invitation on record</span>
          )}
        </dd>
      </dl>
      {admin.invitation && (
        <p className="text-xs text-gray-600">{invitationDetail(admin.invitation)}</p>
      )}
      <div aria-live="polite">{notice && <Alert tone={notice.tone}>{notice.text}</Alert>}</div>
      {canResend && !confirming && (
        <Button
          variant="secondary"
          aria-label={`Resend invite to ${admin.name}`}
          onClick={() => {
            setNotice(null);
            setConfirming(true);
          }}
        >
          <MailIcon className="size-4" />
          Resend invite
        </Button>
      )}
      {canResend && confirming && (
        <div className="space-y-2.5 rounded-lg border border-gray-200 bg-gray-50 p-3">
          <p className="text-sm text-gray-700">
            {admin.name} gets an email with a new link that works for 72 hours. Any link sent
            earlier stops working.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button autoFocus loading={resend.isPending} onClick={() => void send()}>
              Send new invite
            </Button>
            <Button
              variant="secondary"
              disabled={resend.isPending}
              onClick={() => {
                setConfirming(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
      {admin.status === 'invited' && tenant.status !== 'active' && (
        <p className="text-xs text-gray-600">Activate the business to send the invite again.</p>
      )}
    </li>
  );
}

/** The page can be newer than the backend for a few minutes during a deploy: no `admins` then. */
function noAdminsText(tenant: TenantListItem): string {
  return tenant.admins === undefined ? 'Admin information unavailable' : 'No admin';
}

export function TenantAdmins({ tenant }: { tenant: TenantListItem }) {
  const admins = tenant.admins ?? [];
  return (
    <section
      aria-labelledby="tenant-admins-heading"
      className="rounded-xl border border-gray-200 bg-white p-4"
    >
      <h3
        id="tenant-admins-heading"
        className="text-xs font-semibold tracking-wide text-gray-500 uppercase"
      >
        Business admins
      </h3>
      {admins.length === 0 ? (
        <p className="mt-2 text-sm text-gray-600">{noAdminsText(tenant)}</p>
      ) : (
        <ul className="mt-3 divide-y divide-gray-100">
          {admins.map((admin) => (
            <AdminRow key={admin.id} tenant={tenant} admin={admin} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** For the business list: the first admin, and their invitation while it still matters. */
export function FirstAdmin({ tenant }: { tenant: TenantListItem }) {
  const admins = tenant.admins ?? [];
  const admin = admins[0];
  if (!admin) return <p className="text-xs text-gray-500">{noAdminsText(tenant)}</p>;
  const others = admins.length - 1;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500">
      <span className="text-gray-900">
        <span className="sr-only">Admin: </span>
        {admin.name}
      </span>
      <span className="min-w-0 break-all">{admin.email ?? 'No email address'}</span>
      <Badge tone={ACCOUNT_TONE[admin.status]}>{ACCOUNT_LABELS[admin.status]}</Badge>
      {admin.status !== 'active' && admin.invitation && (
        <InvitationBadge invitation={admin.invitation} />
      )}
      {others > 0 && <span>+{others} more</span>}
    </div>
  );
}

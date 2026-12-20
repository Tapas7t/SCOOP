// The approval queue (PRD AUTH-10): businesses that signed up themselves. Approve opens the
// business; Reject (optional reason) closes it. The owner is emailed either way.
import { useState } from 'react';
import { CheckCircleIcon, LostIcon, MailIcon, PhoneIcon } from '../../../components/icons';
import { Alert } from '../../../components/ui/Alert';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Dialog } from '../../../components/ui/Dialog';
import { TextAreaField } from '../../../components/ui/TextAreaField';
import { toApiError } from '../../../lib/api/errors';
import { formatPhone, formatRelative } from '../../../lib/format';
import { INDUSTRY_LABELS } from '../../auth/industries';
import { useApproveTenant, usePendingTenants, useRejectTenant } from '../queries';
import type { TenantListItem } from '../types';

export function PendingSignups() {
  const pending = usePendingTenants();
  const [rejecting, setRejecting] = useState<TenantListItem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const rows = pending.data?.data ?? [];

  if (pending.isError) return <Alert tone="error">{toApiError(pending.error).message}</Alert>;
  if (pending.isPending || (rows.length === 0 && notice === null)) return null;

  return (
    <section aria-labelledby="pending-heading" className="space-y-3">
      <div className="flex items-baseline justify-between">
        <h2 id="pending-heading" className="flex items-center gap-2 text-base font-semibold">
          <span aria-hidden="true" className="size-2 rounded-full bg-accent-500" />
          Waiting for approval
        </h2>
        <span className="text-sm text-gray-500">{rows.length} to review</span>
      </div>
      {notice && <Alert tone="success">{notice}</Alert>}
      {rows.length > 0 && (
        <ul className="divide-y divide-gray-200 overflow-hidden rounded-xl border border-gray-200 border-l-4 border-l-accent-500 bg-white shadow-panel">
          {rows.map((tenant) => (
            <PendingRow
              key={tenant.id}
              tenant={tenant}
              onApproved={(emailSent) => {
                setNotice(
                  `${tenant.name} is approved.${emailSent ? ' The owner has been emailed.' : ' The email to the owner could not be sent.'}`,
                );
              }}
              onReject={() => {
                setRejecting(tenant);
              }}
            />
          ))}
        </ul>
      )}
      {rejecting && (
        <RejectDialog
          tenant={rejecting}
          onClose={() => {
            setRejecting(null);
          }}
          onRejected={(emailSent) => {
            setNotice(
              `${rejecting.name} is rejected.${emailSent ? ' The owner has been emailed.' : ''}`,
            );
            setRejecting(null);
          }}
        />
      )}
    </section>
  );
}

function PendingRow({
  tenant,
  onApproved,
  onReject,
}: {
  tenant: TenantListItem;
  onApproved: (emailSent: boolean) => void;
  onReject: () => void;
}) {
  const approve = useApproveTenant();
  const owner = tenant.signup?.owner ?? null;
  const verified = tenant.signup?.emailVerified ?? false;
  const error = approve.error ? toApiError(approve.error).message : null;
  return (
    <li className="flex flex-col gap-4 p-4 md:flex-row md:items-start md:justify-between">
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-semibold text-gray-900">{tenant.name}</p>
          {tenant.industry && <Badge tone="slate">{INDUSTRY_LABELS[tenant.industry]}</Badge>}
          <Badge tone={verified ? 'green' : 'amber'}>
            {verified ? 'Email confirmed' : 'Email not confirmed'}
          </Badge>
        </div>
        {owner && (
          <div className="text-sm text-gray-700">
            <p>{owner.name}</p>
            <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-gray-500">
              {owner.email && (
                <span className="inline-flex items-center gap-1.5">
                  <MailIcon className="size-4" />
                  {owner.email}
                </span>
              )}
              {owner.phone && (
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <PhoneIcon className="size-4" />
                  {formatPhone(owner.phone)}
                </span>
              )}
            </p>
          </div>
        )}
        <p className="text-xs text-gray-500">Signed up {formatRelative(tenant.createdAt)}</p>
        {!verified && (
          <p className="rounded-md bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800">
            Email verification is required before approval. The owner must confirm their email
            first.
          </p>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 md:justify-end">
        <Button
          variant="secondary"
          disabled={approve.isPending}
          onClick={onReject}
          aria-label={`Reject ${tenant.name}`}
        >
          <LostIcon className="size-4" />
          Reject
        </Button>
        <Button
          loading={approve.isPending}
          disabled={!verified || approve.isPending}
          title={verified ? undefined : 'Email verification is required before approval'}
          aria-label={`Approve ${tenant.name}`}
          onClick={() => {
            approve.mutate(tenant.id, {
              onSuccess: (data) => {
                onApproved(data.emailSent);
              },
            });
          }}
        >
          <CheckCircleIcon className="size-4" />
          Approve
        </Button>
      </div>
    </li>
  );
}

function RejectDialog({
  tenant,
  onClose,
  onRejected,
}: {
  tenant: TenantListItem;
  onClose: () => void;
  onRejected: (emailSent: boolean) => void;
}) {
  const reject = useRejectTenant();
  const [reason, setReason] = useState('');
  const error = reject.error ? toApiError(reject.error).message : null;
  return (
    <Dialog
      open
      onClose={onClose}
      role="alertdialog"
      title={`Reject ${tenant.name}?`}
      description="They can't log in, and the owner gets an email saying the business wasn't approved."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            loading={reject.isPending}
            onClick={() => {
              reject.mutate(
                { id: tenant.id, reason: reason.trim() },
                {
                  onSuccess: (data) => {
                    onRejected(data.emailSent);
                  },
                },
              );
            }}
          >
            Reject business
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <Alert tone="error">{error}</Alert>}
        <TextAreaField
          label="Reason (optional)"
          hint="Included in the email to the owner."
          rows={3}
          maxLength={500}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
      </div>
    </Dialog>
  );
}

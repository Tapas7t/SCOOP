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
import {
  type DecisionInput,
  type DecisionOutcome,
  useDecisionNotice,
  useTenantDecision,
} from '../decisions';
import { usePendingTenants } from '../queries';
import type { TenantListItem } from '../types';

export function PendingSignups() {
  const pending = usePendingTenants();
  const { decide, deciding } = useTenantDecision();
  const [rejecting, setRejecting] = useState<TenantListItem | null>(null);
  const [notice, setNotice] = useDecisionNotice();
  // Decided ones leave at once, before the list is fetched again.
  const rows = (pending.data?.data ?? []).filter((t) => t.status === 'pending');
  const loadError = pending.error ? toApiError(pending.error).message : null;

  // The last result and an open dialog stay, whatever happens to the list around them.
  if (rows.length === 0 && notice === null && rejecting === null && loadError === null) return null;

  return (
    <section aria-labelledby="pending-heading" className="space-y-3">
      <div className="flex items-baseline justify-between">
        <h2 id="pending-heading" className="flex items-center gap-2 text-base font-semibold">
          <span aria-hidden="true" className="size-2 rounded-full bg-accent-500" />
          Waiting for approval
        </h2>
        {pending.data && <span className="text-sm text-gray-500">{rows.length} to review</span>}
      </div>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {loadError && <Alert tone="error">{loadError}</Alert>}
      {rows.length > 0 && (
        <ul className="divide-y divide-gray-200 overflow-hidden rounded-xl border border-gray-200 border-l-4 border-l-accent-500 bg-white shadow-panel">
          {rows.map((tenant) => (
            <PendingRow
              key={tenant.id}
              tenant={tenant}
              approving={deciding?.decision === 'approve' && deciding.tenant.id === tenant.id}
              disabled={deciding !== null}
              onApprove={() => {
                setNotice(null);
                void decide({ tenant, decision: 'approve' }).then((outcome) => {
                  if (outcome) setNotice(outcome);
                });
              }}
              onReject={() => {
                setNotice(null);
                setRejecting(tenant);
              }}
            />
          ))}
        </ul>
      )}
      {rejecting && (
        <RejectDialog
          key={rejecting.id}
          tenant={rejecting}
          loading={deciding !== null}
          decide={decide}
          onClose={() => {
            setRejecting(null);
          }}
          onRejected={(outcome) => {
            setNotice(outcome);
            setRejecting(null);
          }}
        />
      )}
    </section>
  );
}

function PendingRow({
  tenant,
  approving,
  disabled,
  onApprove,
  onReject,
}: {
  tenant: TenantListItem;
  approving: boolean;
  disabled: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  const owner = tenant.signup?.owner ?? null;
  const verified = tenant.signup?.emailVerified ?? false;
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
        {tenant.signup?.decidedAt && (
          <p className="text-xs text-gray-600">
            Rejected {formatRelative(tenant.signup.decidedAt)}, before the owner confirmed their
            email.
            {tenant.signup.rejectionReason ? ` Reason: ${tenant.signup.rejectionReason}` : ''}
          </p>
        )}
        {!verified && (
          <p className="rounded-md bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800">
            Email verification is required before approval. The owner must confirm their email
            first.
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 md:justify-end">
        <Button
          variant="secondary"
          disabled={disabled}
          onClick={onReject}
          aria-label={`Reject ${tenant.name}`}
        >
          <LostIcon className="size-4" />
          Reject
        </Button>
        <Button
          loading={approving}
          disabled={!verified || disabled}
          title={verified ? undefined : 'Email verification is required before approval'}
          aria-label={`Approve ${tenant.name}`}
          onClick={onApprove}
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
  loading,
  decide,
  onClose,
  onRejected,
}: {
  tenant: TenantListItem;
  loading: boolean;
  decide: (input: DecisionInput) => Promise<DecisionOutcome | null>;
  onClose: () => void;
  onRejected: (outcome: DecisionOutcome) => void;
}) {
  const [reason, setReason] = useState('');
  const [failure, setFailure] = useState<DecisionOutcome | null>(null);
  const over = failure !== null && !failure.canRetry;

  const submit = async () => {
    setFailure(null);
    const outcome = await decide({ tenant, decision: 'reject', reason: reason.trim() });
    if (outcome?.tone === 'success') onRejected(outcome);
    else if (outcome) setFailure(outcome);
  };

  return (
    <Dialog
      open
      // Stays open until the server answers: closing would hide whether it worked.
      onClose={() => {
        if (!loading) onClose();
      }}
      role="alertdialog"
      title={`Reject ${tenant.name}?`}
      description="They can't log in, and the owner gets an email saying the business wasn't approved."
      footer={
        <>
          <Button variant="secondary" disabled={loading} onClick={onClose}>
            {over ? 'Close' : 'Cancel'}
          </Button>
          {!over && (
            <Button variant="danger" loading={loading} onClick={() => void submit()}>
              Reject business
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-3">
        {failure && <Alert tone="error">{failure.text}</Alert>}
        {!over && (
          <TextAreaField
            label="Reason (optional)"
            hint="Included in the email to the owner."
            rows={3}
            maxLength={500}
            readOnly={loading}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
        )}
      </div>
    </Dialog>
  );
}

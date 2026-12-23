import { useState } from 'react';
import { BanIcon, CheckCircleIcon, MailIcon, PhoneIcon } from '../../../components/icons';
import { Alert } from '../../../components/ui/Alert';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Drawer } from '../../../components/ui/Drawer';
import { EmptyState, ErrorState } from '../../../components/ui/EmptyState';
import { SkeletonBlock } from '../../../components/ui/Skeleton';
import { toApiError } from '../../../lib/api/errors';
import { formatPhone } from '../../../lib/format';
import { INDUSTRY_LABELS } from '../../auth/industries';
import { type DecisionOutcome, useTenantDecision } from '../decisions';
import { useTenant, useUpdateTenantStatus } from '../queries';
import type { TenantListItem, TenantStatus } from '../types';
import { TenantAdmins } from './TenantAdmins';
import { formatUtcOffset } from './timezones';

const STATUS_TONE: Record<TenantStatus, 'green' | 'amber' | 'red' | 'slate'> = {
  pending: 'amber',
  active: 'green',
  suspended: 'amber',
  rejected: 'slate',
  deleted: 'red',
};

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

interface TenantDetailDrawerProps {
  tenant: TenantListItem | null;
  onClose: () => void;
}

/** Keyed by business: messages, errors and confirmations of one never show up on another. */
export function TenantDetailDrawer({ tenant, onClose }: TenantDetailDrawerProps) {
  return <TenantDetails key={tenant?.id ?? 'none'} tenant={tenant} onClose={onClose} />;
}

function TenantDetails({ tenant: row, onClose }: TenantDetailDrawerProps) {
  const current = useTenant(row);
  const [openedAt] = useState(() => Date.now());
  const loadError = current.error ? toApiError(current.error) : null;
  // A backend older than this page has no such route (404) and sends no `admins`: expected for a
  // few minutes during a deploy, and the list row is enough. Any other failure is shown.
  const oldBackend = loadError?.status === 404 && row?.admins === undefined;
  const gone = loadError?.status === 404 && !oldBackend;
  // Only what the server said since this was opened: the list row and an earlier visit's answer
  // may be out of date, and the actions below depend on the status.
  const loaded = current.data && current.dataUpdatedAt >= openedAt ? current.data : null;
  const tenant = gone ? null : (loaded ?? (oldBackend ? row : null));
  const refreshError = oldBackend ? null : loadError;
  const updateStatus = useUpdateTenantStatus();
  const { decide, deciding } = useTenantDecision();
  const [confirmSuspend, setConfirmSuspend] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [decision, setDecision] = useState<DecisionOutcome | null>(null);

  const error = updateStatus.error;

  // Stays open until the server answers a decision: closing would hide whether it worked.
  const handleClose = () => {
    if (deciding === null) onClose();
  };

  const verified = tenant?.signup ? tenant.signup.emailVerified : true;

  return (
    <Drawer
      open={row !== null}
      onClose={handleClose}
      label="Business details"
      title={
        row ? (
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-base font-semibold text-gray-900">
              {(tenant ?? row).name}
            </h2>
            {tenant && <Badge tone={STATUS_TONE[tenant.status]}>{tenant.status}</Badge>}
          </div>
        ) : undefined
      }
    >
      {!tenant &&
        (gone ? (
          <EmptyState title="This business no longer exists">
            It was deleted after the list was loaded.
          </EmptyState>
        ) : loadError && !current.isFetching ? (
          <ErrorState error={current.error} onRetry={() => void current.refetch()} />
        ) : (
          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <SkeletonBlock label="Loading business details" rows={6} />
          </div>
        ))}
      {tenant && (
        <div className="space-y-5">
          {actionNotice && <Alert tone="success">{actionNotice}</Alert>}
          {error && <Alert tone="error">{toApiError(error).message}</Alert>}
          {refreshError && (
            <Alert tone="error">
              Couldn&apos;t load the latest details, so these may be out of date.{' '}
              {refreshError.message}{' '}
              <button
                type="button"
                className="font-semibold underline"
                onClick={() => void current.refetch()}
              >
                Try again
              </button>
            </Alert>
          )}

          {/* Business Profile */}
          <section className="rounded-xl border border-gray-200 bg-white p-4">
            <h3 className="text-xs font-semibold tracking-wide text-gray-500 uppercase">
              Business profile
            </h3>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-xs text-gray-500">Slug</dt>
                <dd className="mt-0.5 font-mono text-gray-900">{tenant.slug}</dd>
              </div>
              <div>
                <dt className="text-xs text-gray-500">Industry</dt>
                <dd className="mt-0.5 text-gray-900">
                  {tenant.industry ? INDUSTRY_LABELS[tenant.industry] : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-gray-500">Country / Currency</dt>
                <dd className="mt-0.5 text-gray-900">
                  {tenant.country} · {tenant.currency}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-gray-500">Created</dt>
                <dd className="mt-0.5 text-gray-900">
                  {dateFormat.format(new Date(tenant.createdAt))}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-xs text-gray-500">Time zone</dt>
                <dd className="mt-0.5 font-medium text-gray-900">
                  {tenant.timezone}{' '}
                  <span className="text-xs font-normal text-gray-500 tabular-nums">
                    ({formatUtcOffset(tenant.timezone)})
                  </span>
                </dd>
                <p className="mt-0.5 text-xs text-gray-500">
                  Determines reporting period boundaries, business dates, and SLA working hours.
                </p>
              </div>
            </dl>
          </section>

          <TenantAdmins key={tenant.id} tenant={tenant} />

          {/* Team & User Counts */}
          <section className="rounded-xl border border-gray-200 bg-white p-4">
            <h3 className="text-xs font-semibold tracking-wide text-gray-500 uppercase">
              Users &amp; roles
            </h3>
            <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-gray-50 p-2.5">
                <dd className="text-lg font-bold text-gray-900 tabular-nums">
                  {tenant.userCounts.total}
                </dd>
                <dt className="text-xs text-gray-500">Total users</dt>
              </div>
              <div className="rounded-lg bg-gray-50 p-2.5">
                <dd className="text-lg font-bold text-gray-900 tabular-nums">
                  {tenant.userCounts.admins}
                </dd>
                <dt className="text-xs text-gray-500">Admins</dt>
              </div>
              <div className="rounded-lg bg-gray-50 p-2.5">
                <dd className="text-lg font-bold text-gray-900 tabular-nums">
                  {tenant.userCounts.agents}
                </dd>
                <dt className="text-xs text-gray-500">Agents</dt>
              </div>
              <div className="rounded-lg bg-gray-50 p-2.5">
                <dd className="text-base font-semibold text-status-won-text tabular-nums">
                  {tenant.userCounts.active}
                </dd>
                <dt className="text-xs text-gray-500">Active</dt>
              </div>
              <div className="rounded-lg bg-gray-50 p-2.5">
                <dd className="text-base font-semibold text-brand-700 tabular-nums">
                  {tenant.userCounts.invited}
                </dd>
                <dt className="text-xs text-gray-500">Invited</dt>
              </div>
              <div className="rounded-lg bg-gray-50 p-2.5">
                <dd className="text-base font-semibold text-gray-600 tabular-nums">
                  {tenant.userCounts.deactivated}
                </dd>
                <dt className="text-xs text-gray-500">Deactivated</dt>
              </div>
            </dl>
          </section>

          {/* Signup & Verification Status */}
          <section className="rounded-xl border border-gray-200 bg-white p-4">
            <h3 className="text-xs font-semibold tracking-wide text-gray-500 uppercase">
              Onboarding &amp; verification
            </h3>
            {tenant.signup ? (
              <div className="mt-3 space-y-2.5 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={tenant.signup.emailVerified ? 'green' : 'amber'}>
                    {tenant.signup.emailVerified ? 'Email verified' : 'Email not verified'}
                  </Badge>
                  {tenant.signup.decidedAt && (
                    <span className="text-xs text-gray-500">
                      {tenant.status === 'pending' ? 'Rejected earlier, on' : 'Decided'}{' '}
                      {dateFormat.format(new Date(tenant.signup.decidedAt))}
                    </span>
                  )}
                </div>
                {tenant.signup.owner && (
                  <div className="space-y-1 text-gray-700">
                    <p className="font-medium text-gray-900">{tenant.signup.owner.name}</p>
                    {tenant.signup.owner.email && (
                      <p className="flex items-center gap-1.5 text-xs text-gray-600">
                        <MailIcon className="size-3.5" />
                        {tenant.signup.owner.email}
                      </p>
                    )}
                    {tenant.signup.owner.phone && (
                      <p className="flex items-center gap-1.5 text-xs text-gray-600 tabular-nums">
                        <PhoneIcon className="size-3.5" />
                        {formatPhone(tenant.signup.owner.phone)}
                      </p>
                    )}
                  </div>
                )}
                {tenant.signup.rejectionReason && (
                  <p className="rounded-lg bg-gray-50 p-2.5 text-xs text-gray-700">
                    <span className="font-semibold">Rejection note:</span>{' '}
                    {tenant.signup.rejectionReason}
                  </p>
                )}
              </div>
            ) : (
              <p className="mt-2 text-sm text-gray-600">
                Provisioned directly by a Platform Owner.
              </p>
            )}
          </section>

          {/* Management Actions */}
          {tenant.status !== 'deleted' && (
            <section className="rounded-xl border border-gray-200 bg-white p-4">
              <h3 className="text-xs font-semibold tracking-wide text-gray-500 uppercase">
                Management actions
              </h3>
              {/* By the button that caused it: the top of the drawer may be scrolled away. */}
              {decision && (
                <div className="mt-3">
                  <Alert tone={decision.tone}>{decision.text}</Alert>
                </div>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {tenant.status === 'active' &&
                  (!confirmSuspend ? (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setConfirmSuspend(true);
                        setActionNotice(null);
                        setDecision(null);
                      }}
                    >
                      <BanIcon className="size-4" />
                      Suspend business
                    </Button>
                  ) : (
                    <>
                      <Button
                        variant="danger"
                        loading={updateStatus.isPending}
                        onClick={() => {
                          updateStatus.mutate(
                            { id: tenant.id, status: 'suspended' },
                            {
                              onSuccess: (res) => {
                                setConfirmSuspend(false);
                                setActionNotice(
                                  `${tenant.name} suspended (${String(res.sessionsRevoked)} active session${res.sessionsRevoked === 1 ? '' : 's'} revoked).`,
                                );
                              },
                            },
                          );
                        }}
                      >
                        <BanIcon className="size-4" />
                        Confirm suspend
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setConfirmSuspend(false);
                        }}
                      >
                        Cancel
                      </Button>
                    </>
                  ))}

                {tenant.status === 'suspended' && (
                  <Button
                    variant="secondary"
                    loading={updateStatus.isPending}
                    onClick={() => {
                      updateStatus.mutate(
                        { id: tenant.id, status: 'active' },
                        {
                          onSuccess: () => {
                            setActionNotice(`${tenant.name} reactivated.`);
                          },
                        },
                      );
                    }}
                  >
                    <CheckCircleIcon className="size-4" />
                    Reactivate business
                  </Button>
                )}

                {(tenant.status === 'rejected' || tenant.status === 'pending') && (
                  <div className="space-y-2">
                    <Button
                      loading={deciding !== null}
                      disabled={!verified}
                      onClick={() => {
                        setDecision(null);
                        void decide({ tenant, decision: 'approve' }).then((outcome) => {
                          if (outcome) setDecision(outcome);
                        });
                      }}
                    >
                      <CheckCircleIcon className="size-4" />
                      Approve business
                    </Button>
                    {!verified && (
                      <p className="text-xs text-amber-800">
                        Email verification is required before approval.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      )}
    </Drawer>
  );
}

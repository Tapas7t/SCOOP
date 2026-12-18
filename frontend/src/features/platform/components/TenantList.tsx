import { useState } from 'react';
import { Alert } from '../../../components/ui/Alert';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Spinner } from '../../../components/ui/Spinner';
import { toApiError } from '../../../lib/api/errors';
import { useApproveTenant, useTenants, useUpdateTenantStatus } from '../queries';
import type { TenantListItem, TenantStatus } from '../types';
import { BanIcon, CheckCircleIcon } from '../../../components/icons';

const STATUS_TONE: Record<TenantStatus, 'green' | 'amber' | 'red' | 'slate'> = {
  pending: 'amber',
  active: 'green',
  suspended: 'amber',
  rejected: 'slate',
  deleted: 'red',
};

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

function StatusAction({ tenant }: { tenant: TenantListItem }) {
  const update = useUpdateTenantStatus();
  const [confirming, setConfirming] = useState(false);
  const suspend = tenant.status === 'active';
  const error = update.error ? toApiError(update.error).message : null;

  // Signups waiting for a decision are handled in the approval queue above.
  if (tenant.status === 'deleted' || tenant.status === 'pending') return null;
  if (tenant.status === 'rejected') return <ApproveRejected tenant={tenant} />;
  if (suspend && !confirming) {
    return (
      <Button
        variant="secondary"
        onClick={() => {
          setConfirming(true);
        }}
      >
        <BanIcon className="size-4" />
        Suspend
      </Button>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {error && <span className="text-sm text-red-600">{error}</span>}
      {suspend && (
        <Button
          variant="ghost"
          onClick={() => {
            setConfirming(false);
          }}
        >
          Cancel
        </Button>
      )}
      <Button
        variant={suspend ? 'danger' : 'secondary'}
        loading={update.isPending}
        onClick={() => {
          update.mutate(
            { id: tenant.id, status: suspend ? 'suspended' : 'active' },
            {
              onSuccess: () => {
                setConfirming(false);
              },
            },
          );
        }}
        aria-label={`${suspend ? 'Confirm suspend' : 'Activate'} ${tenant.name}`}
      >
        {suspend ? <BanIcon className="size-4" /> : <CheckCircleIcon className="size-4" />}
        {suspend ? 'Confirm suspend' : 'Activate'}
      </Button>
    </div>
  );
}

/** A business rejected earlier can still be approved. */
function ApproveRejected({ tenant }: { tenant: TenantListItem }) {
  const approve = useApproveTenant();
  const error = approve.error ? toApiError(approve.error).message : null;
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {error && <span className="text-sm text-red-600">{error}</span>}
      <Button
        variant="secondary"
        loading={approve.isPending}
        aria-label={`Approve ${tenant.name}`}
        onClick={() => {
          approve.mutate(tenant.id);
        }}
      >
        <CheckCircleIcon className="size-4" />
        Approve
      </Button>
    </div>
  );
}

export function TenantList() {
  const [page, setPage] = useState(1);
  const tenants = useTenants(page);

  if (tenants.isPending) {
    return (
      <div role="status" className="flex justify-center py-12 text-brand-600">
        <Spinner className="size-6" />
        <span className="sr-only">Loading businesses</span>
      </div>
    );
  }
  if (tenants.isError) {
    return <Alert tone="error">{toApiError(tenants.error).message}</Alert>;
  }

  const { data, pagination } = tenants.data;
  return (
    <section aria-labelledby="tenants-heading" className="space-y-3">
      <div className="flex items-baseline justify-between">
        <h2 id="tenants-heading" className="text-base font-semibold">
          Businesses
        </h2>
        <span className="text-sm text-gray-500">{pagination.total} total</span>
      </div>

      {data.length === 0 ? (
        <p className="rounded-xl bg-white p-6 text-center text-sm text-gray-600 ring-1 ring-gray-200">
          No businesses yet. Add the first one.
        </p>
      ) : (
        <ul className="divide-y divide-gray-200 overflow-hidden rounded-xl bg-white border border-gray-200 shadow-panel">
          {data.map((tenant) => (
            <li
              key={tenant.id}
              className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate font-medium">{tenant.name}</p>
                  <Badge tone={STATUS_TONE[tenant.status]}>{tenant.status}</Badge>
                </div>
                <p className="mt-0.5 text-sm text-gray-500">
                  {tenant.slug} · {tenant.timezone} · since{' '}
                  {dateFormat.format(new Date(tenant.createdAt))}
                </p>
                <p className="mt-1 text-sm text-gray-700">
                  {tenant.userCounts.admins} admin{tenant.userCounts.admins === 1 ? '' : 's'} ·{' '}
                  {tenant.userCounts.agents} agent{tenant.userCounts.agents === 1 ? '' : 's'} ·{' '}
                  {tenant.userCounts.active} active · {tenant.userCounts.invited} invited
                </p>
              </div>
              <StatusAction tenant={tenant} />
            </li>
          ))}
        </ul>
      )}

      {pagination.totalPages > 1 && (
        <nav aria-label="Pagination" className="flex items-center justify-between">
          <Button
            variant="secondary"
            disabled={page <= 1}
            onClick={() => {
              setPage((p) => p - 1);
            }}
          >
            Previous
          </Button>
          <span className="text-sm text-gray-600">
            Page {pagination.page} of {pagination.totalPages}
          </span>
          <Button
            variant="secondary"
            disabled={page >= pagination.totalPages}
            onClick={() => {
              setPage((p) => p + 1);
            }}
          >
            Next
          </Button>
        </nav>
      )}
    </section>
  );
}

import { useEffect, useState } from 'react';
import { BanIcon, CheckCircleIcon, SearchIcon } from '../../../components/icons';
import { Alert } from '../../../components/ui/Alert';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { EmptyState, ErrorState } from '../../../components/ui/EmptyState';
import { Pagination } from '../../../components/ui/Pagination';
import { Panel } from '../../../components/ui/Panel';
import { Segment, SegmentedControl } from '../../../components/ui/SegmentedControl';
import { Spinner } from '../../../components/ui/Spinner';
import { TableShell, TD, TH } from '../../../components/ui/Table';
import { toApiError } from '../../../lib/api/errors';
import { INDUSTRY_LABELS } from '../../auth/industries';
import { useDebounced } from '../../leads/useDebounced';
import { type DecisionInput, type DecisionOutcome, useTenantDecision } from '../decisions';
import { useTenants, useUpdateTenantStatus } from '../queries';
import type { TenantListItem, TenantStatus } from '../types';
import { FirstAdmin } from './TenantAdmins';
import { formatUtcOffset } from './timezones';

const STATUS_TONE: Record<TenantStatus, 'green' | 'amber' | 'red' | 'slate'> = {
  pending: 'amber',
  active: 'green',
  suspended: 'amber',
  rejected: 'slate',
  deleted: 'red',
};

const STATUS_FILTERS: { value: 'all' | TenantStatus; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'pending', label: 'Pending' },
  { value: 'suspended', label: 'Suspended' },
  { value: 'rejected', label: 'Rejected' },
];

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

function StatusAction({
  tenant,
  deciding,
  onApprove,
}: {
  tenant: TenantListItem;
  deciding: DecisionInput | null;
  onApprove: (tenant: TenantListItem) => void;
}) {
  const update = useUpdateTenantStatus();
  const [confirming, setConfirming] = useState(false);
  const suspend = tenant.status === 'active';
  const error = update.error ? toApiError(update.error).message : null;

  if (tenant.status === 'deleted' || tenant.status === 'pending') return null;
  if (tenant.status === 'rejected') {
    return <ApproveRejected tenant={tenant} deciding={deciding} onApprove={onApprove} />;
  }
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
      {error && <span className="text-xs text-red-600">{error}</span>}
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

function ApproveRejected({
  tenant,
  deciding,
  onApprove,
}: {
  tenant: TenantListItem;
  deciding: DecisionInput | null;
  onApprove: (tenant: TenantListItem) => void;
}) {
  const verified = tenant.signup?.emailVerified ?? false;
  return (
    <Button
      variant="secondary"
      loading={deciding?.tenant.id === tenant.id}
      disabled={!verified || deciding !== null}
      title={verified ? undefined : 'Email verification is required before approval'}
      aria-label={`Approve ${tenant.name}`}
      onClick={() => {
        onApprove(tenant);
      }}
    >
      <CheckCircleIcon className="size-4" />
      Approve
    </Button>
  );
}

export interface TenantFilters {
  status: 'all' | TenantStatus;
  search: string;
  page: number;
}

export function TenantList({
  filters,
  onFiltersChange,
  onSelectTenant,
}: {
  filters: TenantFilters;
  /** Merged into `filters`. A new status or search comes with page 1. */
  onFiltersChange: (change: Partial<TenantFilters>) => void;
  onSelectTenant: (tenant: TenantListItem) => void;
}) {
  const { status, page } = filters;
  const typed = filters.search.trim();
  const debounced = useDebounced(typed);
  const search = typed === '' ? '' : debounced; // clearing applies at once
  // Kept here, not in the row: an approved business leaves the "Rejected" list.
  const { decide, deciding } = useTenantDecision();
  const [notice, setNotice] = useState<DecisionOutcome | null>(null);
  const approve = (tenant: TenantListItem) => {
    setNotice(null);
    void decide({ tenant, decision: 'approve' }).then((outcome) => {
      if (outcome) setNotice(outcome);
    });
  };

  const tenants = useTenants(page, 20, status === 'all' ? undefined : status, search);
  // Shown while the next page or search result is on its way.
  const updating = tenants.isPlaceholderData || search !== typed;

  // The page can be gone: businesses left this status, or were deleted.
  const lastPage = tenants.isPlaceholderData
    ? undefined
    : tenants.data && Math.max(1, tenants.data.pagination.totalPages);
  useEffect(() => {
    if (lastPage !== undefined && page > lastPage) onFiltersChange({ page: lastPage });
  }, [lastPage, page, onFiltersChange]);

  const handleStatusChange = (next: 'all' | TenantStatus) => {
    setNotice(null);
    onFiltersChange({ status: next, page: 1 });
  };

  // A failed refresh keeps the last list, and any message with it.
  const visible = tenants.data?.data;
  const pagination = tenants.data?.pagination;
  const count = pagination
    ? `${String(pagination.total)} ${status === 'all' ? 'total' : status} business${pagination.total === 1 ? '' : 'es'}${search ? ` matching “${search}”` : ''}.`
    : null;

  return (
    <Panel
      title="Businesses"
      description={
        <span aria-live="polite">
          {count === null
            ? tenants.isPending
              ? 'Loading…'
              : 'Not loaded.'
            : updating
              ? 'Updating…'
              : count}
        </span>
      }
      bodyClassName=""
      actions={
        <div className="relative w-full sm:w-64">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-gray-400" />
          <input
            type="search"
            value={filters.search}
            maxLength={120}
            aria-label="Search businesses"
            placeholder="Search businesses"
            onChange={(e) => {
              onFiltersChange({ search: e.target.value, page: 1 });
            }}
            className="min-h-9 w-full rounded-lg border border-gray-300 bg-white py-1.5 pr-3 pl-9 text-sm text-gray-900 focus:border-brand-500 focus:outline-none"
          />
        </div>
      }
    >
      <div className="border-b border-gray-100 px-6 py-3">
        <SegmentedControl label="Business status filter">
          {STATUS_FILTERS.map((f) => (
            <Segment
              key={f.value}
              pressed={status === f.value}
              onClick={() => {
                handleStatusChange(f.value);
              }}
            >
              {f.label}
            </Segment>
          ))}
        </SegmentedControl>
      </div>

      {notice && (
        <div className="px-6 pt-4 pb-2">
          <Alert tone={notice.tone}>{notice.text}</Alert>
        </div>
      )}

      {!visible ? (
        tenants.isFetching ? (
          <div role="status" className="flex justify-center py-12 text-brand-600">
            <Spinner className="size-6" />
            <span className="sr-only">Loading businesses</span>
          </div>
        ) : (
          <ErrorState error={tenants.error} onRetry={() => void tenants.refetch()} />
        )
      ) : visible.length === 0 ? (
        <div className="p-6">
          {search ? (
            <EmptyState
              title="No matching businesses"
              action={
                <Button
                  variant="secondary"
                  onClick={() => {
                    onFiltersChange({ search: '', page: 1 });
                  }}
                >
                  Clear search
                </Button>
              }
            >
              Nothing {status === 'all' ? '' : `with status “${status}” `}matches “{search}”.
            </EmptyState>
          ) : (
            <EmptyState title="No businesses found">
              {status === 'all'
                ? 'Businesses appear here once they are added or sign up.'
                : 'No workspaces match the selected status filter.'}
            </EmptyState>
          )}
        </div>
      ) : (
        <div aria-busy={updating} className={updating ? 'opacity-60 transition-opacity' : ''}>
          {/* Mobile cards */}
          <ul className="divide-y divide-gray-100 md:hidden" aria-label="Businesses">
            {visible.map((tenant) => (
              <li key={tenant.id} className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectTenant(tenant);
                        }}
                        className="truncate text-left font-semibold text-gray-900 hover:text-brand-700 hover:underline"
                      >
                        {tenant.name}
                      </button>
                      <Badge tone={STATUS_TONE[tenant.status]}>{tenant.status}</Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-gray-500">
                      {tenant.slug}
                      {tenant.industry ? ` · ${INDUSTRY_LABELS[tenant.industry]}` : ''}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      onSelectTenant(tenant);
                    }}
                    aria-label={`Details for ${tenant.name}`}
                  >
                    Details
                  </Button>
                </div>

                <FirstAdmin tenant={tenant} />

                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
                  <span>
                    {tenant.timezone} ({formatUtcOffset(tenant.timezone)})
                  </span>
                  <span>
                    {tenant.userCounts.admins} admin{tenant.userCounts.admins === 1 ? '' : 's'} ·{' '}
                    {tenant.userCounts.agents} agent{tenant.userCounts.agents === 1 ? '' : 's'} ·{' '}
                    {tenant.userCounts.total} users
                  </span>
                  <span>Since {dateFormat.format(new Date(tenant.createdAt))}</span>
                </div>

                <div className="flex justify-end">
                  <StatusAction tenant={tenant} deciding={deciding} onApprove={approve} />
                </div>
              </li>
            ))}
          </ul>

          {/* Desktop & tablet table */}
          <div className="hidden md:block">
            <TableShell minWidth={720} label="Businesses">
              <thead className="border-b border-gray-100 bg-gray-50/70">
                <tr>
                  <th scope="col" className={TH}>
                    Business
                  </th>
                  <th scope="col" className={TH}>
                    Status
                  </th>
                  <th scope="col" className={TH}>
                    Timezone
                  </th>
                  <th scope="col" className={`${TH} text-right`}>
                    Users
                  </th>
                  <th scope="col" className={TH}>
                    Created
                  </th>
                  <th scope="col" className={`${TH} text-right`}>
                    Actions
                  </th>
                </tr>
              </thead>
              {visible.map((tenant) => (
                <tbody
                  key={tenant.id}
                  className="border-t border-gray-100 first-of-type:border-t-0 hover:bg-gray-50/60"
                >
                  <tr>
                    <th scope="row" className={`${TD} font-normal`}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectTenant(tenant);
                        }}
                        className="text-left font-semibold text-gray-900 hover:text-brand-700 hover:underline"
                      >
                        {tenant.name}
                      </button>
                      <p className="mt-0.5 text-xs text-gray-500">
                        {tenant.slug}
                        {tenant.industry ? ` · ${INDUSTRY_LABELS[tenant.industry]}` : ''}
                      </p>
                    </th>
                    <td className={TD}>
                      <Badge tone={STATUS_TONE[tenant.status]}>{tenant.status}</Badge>
                    </td>
                    <td className={TD}>
                      <span className="text-gray-900">{tenant.timezone}</span>
                      <p className="text-xs text-gray-500 tabular-nums">
                        {formatUtcOffset(tenant.timezone)}
                      </p>
                    </td>
                    <td className={`${TD} text-right tabular-nums`}>
                      <span className="font-semibold text-gray-900">{tenant.userCounts.total}</span>
                      <p className="text-xs text-gray-500">
                        {tenant.userCounts.admins}A · {tenant.userCounts.agents}G
                      </p>
                    </td>
                    <td className={`${TD} whitespace-nowrap text-gray-600`}>
                      {dateFormat.format(new Date(tenant.createdAt))}
                    </td>
                    <td className={`${TD} text-right`}>
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          variant="ghost"
                          onClick={() => {
                            onSelectTenant(tenant);
                          }}
                          aria-label={`Details for ${tenant.name}`}
                        >
                          Details
                        </Button>
                        <StatusAction tenant={tenant} deciding={deciding} onApprove={approve} />
                      </div>
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={6} className="px-6 pb-3">
                      <FirstAdmin tenant={tenant} />
                    </td>
                  </tr>
                </tbody>
              ))}
            </TableShell>
          </div>
        </div>
      )}

      {pagination && pagination.totalPages > 1 && (
        <div className="border-t border-gray-100 px-6 py-4">
          <Pagination
            page={page}
            totalPages={pagination.totalPages}
            total={pagination.total}
            onPage={(next) => {
              onFiltersChange({ page: next });
            }}
          />
        </div>
      )}
    </Panel>
  );
}

import { useState } from 'react';
import { BanIcon, CheckCircleIcon, SearchIcon } from '../../../components/icons';
import { Alert } from '../../../components/ui/Alert';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { EmptyState } from '../../../components/ui/EmptyState';
import { Pagination } from '../../../components/ui/Pagination';
import { Panel } from '../../../components/ui/Panel';
import { Segment, SegmentedControl } from '../../../components/ui/SegmentedControl';
import { Spinner } from '../../../components/ui/Spinner';
import { TableShell, TD, TH } from '../../../components/ui/Table';
import { toApiError } from '../../../lib/api/errors';
import { INDUSTRY_LABELS } from '../../auth/industries';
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

export function TenantList({
  statusFilter,
  onStatusFilterChange,
  onSelectTenant,
}: {
  statusFilter: 'all' | TenantStatus;
  onStatusFilterChange: (next: 'all' | TenantStatus) => void;
  onSelectTenant: (tenant: TenantListItem) => void;
}) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  // Kept here, not in the row: an approved business leaves the "Rejected" list.
  const { decide, deciding } = useTenantDecision();
  const [notice, setNotice] = useState<DecisionOutcome | null>(null);
  const approve = (tenant: TenantListItem) => {
    setNotice(null);
    void decide({ tenant, decision: 'approve' }).then((outcome) => {
      if (outcome) setNotice(outcome);
    });
  };

  const tenants = useTenants(page, 20, statusFilter === 'all' ? undefined : statusFilter);

  const handleStatusChange = (next: 'all' | TenantStatus) => {
    setPage(1);
    setNotice(null);
    onStatusFilterChange(next);
  };

  if (tenants.isPending) {
    return (
      <div role="status" className="flex justify-center py-12 text-brand-600">
        <Spinner className="size-6" />
        <span className="sr-only">Loading businesses</span>
      </div>
    );
  }
  // A failed refresh keeps the last list, and any message with it.
  if (!tenants.data) {
    return <Alert tone="error">{toApiError(tenants.error).message}</Alert>;
  }

  const { data, pagination } = tenants.data;
  const q = search.trim().toLowerCase();
  const visible = q
    ? data.filter(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.slug.toLowerCase().includes(q) ||
          t.timezone.toLowerCase().includes(q),
      )
    : data;

  return (
    <Panel
      title="Businesses"
      description={`${String(pagination.total)} ${statusFilter === 'all' ? 'total' : statusFilter} business${pagination.total === 1 ? '' : 'es'}.`}
      bodyClassName=""
      actions={
        <div className="relative w-full sm:w-64">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-gray-400" />
          <input
            type="search"
            value={search}
            aria-label="Filter loaded businesses"
            placeholder="Filter this page (name, slug, timezone)"
            onChange={(e) => {
              setSearch(e.target.value);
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
              pressed={statusFilter === f.value}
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

      {visible.length === 0 ? (
        <div className="p-6">
          <EmptyState title={q ? 'No matching businesses on this page' : 'No businesses found'}>
            {q
              ? 'Clear the search filter or check another page.'
              : 'No workspaces match the selected status filter.'}
          </EmptyState>
        </div>
      ) : (
        <>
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
        </>
      )}

      {pagination.totalPages > 1 && (
        <div className="border-t border-gray-100 px-6 py-4">
          <Pagination
            page={page}
            totalPages={pagination.totalPages}
            total={pagination.total}
            onPage={setPage}
          />
        </div>
      )}
    </Panel>
  );
}

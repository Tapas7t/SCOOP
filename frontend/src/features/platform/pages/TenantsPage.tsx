import { useState } from 'react';
import { PlusIcon } from '../../../components/icons';
import { Button } from '../../../components/ui/Button';
import { Drawer } from '../../../components/ui/Drawer';
import { PageHeader } from '../../../components/ui/Panel';
import { CreateTenantForm } from '../components/CreateTenantForm';
import { PendingSignups } from '../components/PendingSignups';
import { SignupModeCard } from '../components/SignupModeCard';
import { TenantDetailDrawer } from '../components/TenantDetailDrawer';
import { TenantList } from '../components/TenantList';
import { usePendingTenants, usePlatformOverviewCounts } from '../queries';
import type { TenantListItem, TenantStatus } from '../types';

function OverviewMetric({
  label,
  value,
  tone = 'default',
  active,
  onClick,
}: {
  label: string;
  value: number | undefined;
  tone?: 'default' | 'green' | 'amber';
  active?: boolean;
  onClick: () => void;
}) {
  const valueClass =
    tone === 'green'
      ? 'text-status-won-text'
      : tone === 'amber'
        ? 'text-accent-700'
        : 'text-gray-900';

  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-xl border bg-white p-4 text-left shadow-panel transition-colors hover:border-brand-300 ${
        active ? 'border-brand-600 ring-1 ring-brand-600/20' : 'border-gray-200'
      }`}
    >
      <p className="text-xs font-medium text-gray-500">{label}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${valueClass}`}>
        {value === undefined ? '—' : value.toLocaleString('en-IN')}
      </p>
    </button>
  );
}

export function TenantsPage() {
  const [statusFilter, setStatusFilter] = useState<'all' | TenantStatus>('all');
  const [selectedTenant, setSelectedTenant] = useState<TenantListItem | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const counts = usePlatformOverviewCounts();
  const pending = usePendingTenants();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform Administration"
        description="Oversee registered businesses, review pending sign-ups, and manage platform onboarding."
        actions={
          <Button
            onClick={() => {
              setCreateOpen(true);
            }}
          >
            <PlusIcon className="size-4" />
            Add business
          </Button>
        }
      />

      {/* A. Platform Overview */}
      <section aria-label="Platform overview" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <OverviewMetric
          label="Total businesses"
          value={counts.total.data?.pagination.total}
          active={statusFilter === 'all'}
          onClick={() => {
            setStatusFilter('all');
          }}
        />
        <OverviewMetric
          label="Active businesses"
          value={counts.active.data?.pagination.total}
          tone="green"
          active={statusFilter === 'active'}
          onClick={() => {
            setStatusFilter('active');
          }}
        />
        <OverviewMetric
          label="Pending approvals"
          value={pending.data?.pagination.total}
          tone="amber"
          active={statusFilter === 'pending'}
          onClick={() => {
            setStatusFilter('pending');
          }}
        />
        <OverviewMetric
          label="Suspended businesses"
          value={counts.suspended.data?.pagination.total}
          active={statusFilter === 'suspended'}
          onClick={() => {
            setStatusFilter('suspended');
          }}
        />
      </section>

      {/* Main Content + Governance Rail */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start">
        <div className="min-w-0 space-y-6">
          <PendingSignups />
          <TenantList
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            onSelectTenant={setSelectedTenant}
          />
        </div>

        <aside className="space-y-6 lg:sticky lg:top-20">
          <SignupModeCard />
        </aside>
      </div>

      {/* Create Business Drawer */}
      <Drawer
        open={createOpen}
        onClose={() => {
          setCreateOpen(false);
        }}
        label="Add a business"
        title={<h2 className="text-base font-semibold text-gray-900">Add a business</h2>}
      >
        <CreateTenantForm />
      </Drawer>

      {/* Business Detail Drawer */}
      <TenantDetailDrawer
        tenant={selectedTenant}
        onClose={() => {
          setSelectedTenant(null);
        }}
      />
    </div>
  );
}

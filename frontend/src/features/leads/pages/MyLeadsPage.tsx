import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import AnimatedList from '../../../components/bits/AnimatedList';
import { ClockIcon, InboxIcon, PlusIcon, SearchIcon } from '../../../components/icons';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { EmptyState, ErrorState } from '../../../components/ui/EmptyState';
import { PageHeader } from '../../../components/ui/Panel';
import { MyStatsCard } from '../components/MyStatsCard';
import { SkeletonBlock } from '../../../components/ui/Skeleton';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { Tabs } from '../../../components/ui/Tabs';
import { endOfToday, formatPhone, formatRelative } from '../../../lib/format';
import { DueFollowUpsList } from '../../followUps/DueFollowUpsList';
import { useInfiniteLeads } from '../api';
import { LeadFormDialog } from '../components/LeadFormDialog';
import type { Lead, LeadQuery } from '../types';
import { LeadFlags } from '../components/LeadFlags';
import { useDebounced } from '../useDebounced';

type Tab = 'new' | 'due' | 'open' | 'closed';
const TABS: { id: Tab; label: string; shortLabel?: string }[] = [
  { id: 'new', label: 'New' },
  { id: 'due', label: 'Follow-ups due', shortLabel: 'Due' },
  { id: 'open', label: 'All open', shortLabel: 'Open' },
  { id: 'closed', label: 'Closed' },
];

function queryFor(tab: Tab): Omit<LeadQuery, 'page'> {
  switch (tab) {
    case 'new':
      return { limit: 20, status: 'new', sort: 'newest' };
    case 'due':
      return { limit: 20, followUpDueBefore: endOfToday(), sort: 'followUp' };
    case 'open':
      return { limit: 20, status: 'new,contacted,qualified', sort: 'recentActivity' };
    case 'closed':
      return { limit: 20, status: 'won,lost', sort: 'recentActivity' };
  }
}

const isTab = (value: string | null): value is Tab =>
  value === 'new' || value === 'due' || value === 'open' || value === 'closed';

const EMPTY: Record<Tab, { title: string; text: string }> = {
  new: { title: 'No new leads right now', text: 'New leads assigned to you show up here first.' },
  due: {
    title: 'No follow-ups due today',
    text: 'Follow-ups you schedule show up here on the day.',
  },
  open: { title: 'No open leads', text: 'Leads you are working on show up here.' },
  closed: { title: 'Nothing closed yet', text: 'Leads you mark Won or Lost show up here.' },
};

function LeadCard({ lead }: { lead: Lead }) {
  const overdue = lead.nextFollowUpAt !== null && new Date(lead.nextFollowUpAt) < new Date();
  return (
    <Link
      to={`/agent/leads/${lead.id}`}
      className="block rounded-xl border border-gray-200 bg-white p-4 shadow-panel transition-colors hover:border-brand-300 active:bg-gray-50"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-base font-semibold text-gray-900">{lead.name}</p>
          <p className="truncate text-sm text-gray-600 tabular-nums">
            {formatPhone(lead.phoneE164) || lead.email}
            {lead.city ? ` · ${lead.city}` : ''}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-1">
          <StatusBadge status={lead.status} />
          <LeadFlags flags={lead.flags} />
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-gray-100 pt-3 text-xs text-gray-500">
        {lead.nextFollowUpAt && (
          <span
            className={`inline-flex items-center gap-1 font-semibold ${overdue ? 'text-status-lost-text' : 'text-gray-700'}`}
          >
            <ClockIcon className="size-3.5" />
            {overdue ? 'Overdue: ' : 'Follow-up '}
            {formatRelative(lead.nextFollowUpAt)}
          </span>
        )}
        {lead.doNotCall && <Badge tone="red">Do not call</Badge>}
        <span>
          {lead.lastActivityAt
            ? `Last activity ${formatRelative(lead.lastActivityAt)}`
            : `Added ${formatRelative(lead.createdAt)}`}
        </span>
      </div>
    </Link>
  );
}

/** Agent home (PRD 4.8 WORK-1): mobile-first list of the agent's own leads. */
export function MyLeadsPage({ defaultTab = 'new' }: { defaultTab?: Tab }) {
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab');
  const tab: Tab = isTab(tabParam) ? tabParam : defaultTab;
  const [searchInput, setSearchInput] = useState('');
  const search = useDebounced(searchInput.trim());
  const [creating, setCreating] = useState(false);
  // "Follow-ups due" lists the follow-ups themselves; a search there searches due leads.
  const showFollowUps = tab === 'due' && !search;
  const leads = useInfiniteLeads(
    { ...queryFor(tab), ...(search ? { search } : {}) },
    !showFollowUps,
  );
  const rows = leads.data?.pages.flatMap((p) => p.data) ?? [];
  const total = leads.data?.pages[0]?.pagination.total ?? 0;

  return (
    <section className="space-y-6">
      <PageHeader
        title={defaultTab === 'due' ? 'Follow-ups' : 'My leads'}
        actions={
          <Button
            variant="secondary"
            onClick={() => {
              setCreating(true);
            }}
          >
            <PlusIcon className="size-4" />
            Add
          </Button>
        }
      />

      {defaultTab !== 'due' && <MyStatsCard />}

      <div className="relative">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-gray-500" />
        <label htmlFor="lead-search" className="sr-only">
          Search my leads
        </label>
        <input
          id="lead-search"
          type="search"
          placeholder="Search name, phone, email, city"
          value={searchInput}
          onChange={(e) => {
            setSearchInput(e.target.value);
          }}
          className="block min-h-12 w-full rounded-xl border border-gray-300 bg-white pr-3 pl-9 text-base placeholder:text-gray-500"
        />
      </div>

      <Tabs
        label="Lead lists"
        tabs={TABS}
        value={tab}
        onChange={(id) => {
          setParams({ tab: id }, { replace: true });
        }}
      />

      <div role="tabpanel" aria-label={TABS.find((t) => t.id === tab)?.label} className="space-y-3">
        {showFollowUps ? (
          <DueFollowUpsList />
        ) : leads.isPending ? (
          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <SkeletonBlock label="Loading leads" rows={5} />
          </div>
        ) : leads.isError ? (
          <div className="rounded-xl border border-gray-200 bg-white">
            <ErrorState error={leads.error} onRetry={() => void leads.refetch()} />
          </div>
        ) : rows.length === 0 ? (
          <div className="rounded-xl border border-gray-200 bg-white">
            {search ? (
              <EmptyState title="No leads match your search" icon={<SearchIcon />}>
                Try a name, part of a phone number, or an email.
              </EmptyState>
            ) : (
              <EmptyState title={EMPTY[tab].title} icon={<InboxIcon />}>
                {EMPTY[tab].text}
              </EmptyState>
            )}
          </div>
        ) : (
          <>
            <p className="text-xs font-medium text-gray-500">
              {total} lead{total === 1 ? '' : 's'}
            </p>
            {/* Cards slide in, staggered (React Bits AnimatedList, plain-list mode). */}
            <AnimatedList
              plain
              label="Leads"
              frame={false}
              width="100%"
              gap={12}
              animation="slide"
              animateOnce
              stagger={0.04}
              items={rows.map((lead) => ({ id: lead.id, title: lead.name }))}
              renderItem={(_item, index) => {
                const lead = rows[index];
                return lead ? <LeadCard lead={lead} /> : null;
              }}
            />
            {leads.hasNextPage && (
              <Button
                variant="secondary"
                fullWidth
                size="lg"
                loading={leads.isFetchingNextPage}
                onClick={() => void leads.fetchNextPage()}
              >
                Load more
              </Button>
            )}
          </>
        )}
      </div>

      <LeadFormDialog
        open={creating}
        leadHref={(id) => `/agent/leads/${id}`}
        onClose={() => {
          setCreating(false);
        }}
      />
    </section>
  );
}

import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { PlusIcon, SearchIcon } from '../../../components/icons';
import { Alert } from '../../../components/ui/Alert';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Spinner } from '../../../components/ui/Spinner';
import { toApiError } from '../../../lib/api/errors';
import { endOfToday, formatPhone, formatRelative } from '../../../lib/format';
import { useInfiniteLeads } from '../api';
import { LeadFormDialog } from '../components/LeadFormDialog';
import { StatusBadge } from '../components/StatusBadge';
import type { LeadQuery } from '../types';
import { useDebounced } from '../useDebounced';
import { DueFollowUpsList } from '../../followUps/DueFollowUpsList';

type Tab = 'new' | 'due' | 'open' | 'closed';
const TABS: { id: Tab; label: string }[] = [
  { id: 'new', label: 'New' },
  { id: 'due', label: 'Follow-ups due' },
  { id: 'open', label: 'All open' },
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
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-slate-900">My leads</h1>
        <Button
          variant="secondary"
          onClick={() => {
            setCreating(true);
          }}
        >
          <PlusIcon className="size-4" />
          Add
        </Button>
      </div>

      <div className="relative">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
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
          className="block min-h-11 w-full rounded-xl border border-slate-300 bg-white pr-3 pl-9 text-base shadow-xs focus:outline-2 focus:outline-brand-500 sm:text-sm"
        />
      </div>

      <div role="tablist" aria-label="Lead lists" className="-mx-4 flex gap-1 overflow-x-auto px-4">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => {
              setParams({ tab: t.id }, { replace: true });
            }}
            className={`shrink-0 rounded-full px-4 py-2 text-sm font-medium ${
              tab === t.id
                ? 'bg-brand-600 text-white'
                : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" aria-label={TABS.find((t) => t.id === tab)?.label} className="space-y-3">
        {showFollowUps ? (
          <DueFollowUpsList />
        ) : leads.isPending ? (
          <div role="status" className="flex justify-center py-12 text-brand-600">
            <Spinner className="size-6" />
            <span className="sr-only">Loading leads</span>
          </div>
        ) : leads.isError ? (
          <Alert tone="error">{toApiError(leads.error).message}</Alert>
        ) : rows.length === 0 ? (
          <p className="rounded-2xl bg-white p-8 text-center text-sm text-slate-600 ring-1 ring-slate-200">
            {search
              ? 'No leads match your search.'
              : tab === 'new'
                ? 'No new leads right now.'
                : tab === 'due'
                  ? 'No follow-ups due today.'
                  : 'Nothing here yet.'}
          </p>
        ) : (
          <>
            <p className="text-xs text-slate-500">
              {total} lead{total === 1 ? '' : 's'}
            </p>
            <ul className="space-y-2">
              {rows.map((lead) => (
                <li key={lead.id}>
                  <Link
                    to={`/agent/leads/${lead.id}`}
                    className="block rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200 hover:ring-brand-300"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-slate-900">{lead.name}</p>
                        <p className="truncate text-sm text-slate-500">
                          {formatPhone(lead.phoneE164) || lead.email}
                          {lead.city ? ` · ${lead.city}` : ''}
                        </p>
                      </div>
                      <StatusBadge status={lead.status} />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      {lead.nextFollowUpAt && (
                        <Badge tone={new Date(lead.nextFollowUpAt) < new Date() ? 'red' : 'amber'}>
                          Follow-up {formatRelative(lead.nextFollowUpAt)}
                        </Badge>
                      )}
                      {lead.doNotCall && <Badge tone="red">Do not call</Badge>}
                      <span>
                        {lead.lastActivityAt
                          ? `Last activity ${formatRelative(lead.lastActivityAt)}`
                          : `Added ${formatRelative(lead.createdAt)}`}
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            {leads.hasNextPage && (
              <Button
                variant="secondary"
                fullWidth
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
        detailBasePath="/agent/leads"
        onClose={() => {
          setCreating(false);
        }}
      />
    </section>
  );
}

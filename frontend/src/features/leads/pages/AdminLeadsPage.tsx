import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  ClockIcon,
  CloseIcon,
  DownloadIcon,
  FilterIcon,
  InboxIcon,
  NoteIcon,
  PlusIcon,
  SearchIcon,
  StaleIcon,
  UserPlusIcon,
} from '../../../components/icons';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { DateRangePicker } from '../../../components/ui/DateRangePicker';
import { EmptyState, ErrorState } from '../../../components/ui/EmptyState';
import { PageHeader, Panel } from '../../../components/ui/Panel';
import { Pagination } from '../../../components/ui/Pagination';
import { SelectField } from '../../../components/ui/SelectField';
import { SkeletonBlock } from '../../../components/ui/Skeleton';
import { Tabs } from '../../../components/ui/Tabs';
import { toApiError } from '../../../lib/api/errors';
import { formatRangeShort } from '../../../lib/dateRange';
import { STATUS_LABEL, STATUS_ORDER } from '../../../lib/status';
import { useAuth } from '../../auth/authContext';
import { useActiveAgents, useTeamMember } from '../../team/api';
import { downloadLeadsCsv, useAssignLeads, useLeads } from '../api';
import { LeadDrawer } from '../components/LeadDrawer';
import { LeadFormDialog } from '../components/LeadFormDialog';
import { LeadsTable } from '../components/LeadsTable';
import type { LeadSort, LeadStatus } from '../types';
import { useDebounced } from '../useDebounced';
import { FILTER_KEYS, readFilters, toLeadQuery, withLead } from '../urlFilters';

type FilterKey = (typeof FILTER_KEYS)[number];
const FLAG_LABEL: Record<string, string> = {
  needsAssignment: 'Needs assignment',
  overdue: 'Overdue',
  stale: 'Stale',
};
const OPEN = 'new,contacted,qualified';

/** Quick views over the Flag filter: the lists that need someone to act (PRD REP-4). */
type View = 'all' | 'overdue' | 'stale' | 'needsAssignment' | 'recentNote';
const VIEWS: {
  id: View;
  label: string;
  shortLabel?: string;
  icon: typeof InboxIcon;
}[] = [
  { id: 'all', label: 'All leads', shortLabel: 'All', icon: InboxIcon },
  { id: 'overdue', label: 'Overdue', icon: ClockIcon },
  { id: 'stale', label: 'Stale', icon: StaleIcon },
  { id: 'needsAssignment', label: 'Needs an agent', shortLabel: 'No agent', icon: UserPlusIcon },
  { id: 'recentNote', label: 'Recent notes', shortLabel: 'Notes', icon: NoteIcon },
];
const VIEW_HINT: Partial<Record<View, string>> = {
  overdue: 'Not contacted within the first-contact time. Select leads to reassign them.',
  stale: 'Open leads with no activity for too long. Select leads to reassign them.',
  needsAssignment: 'No active agent could take these. Select leads to assign them.',
  recentNote: 'Leads with a note in the last 24 hours, newest note first.',
};

function statusLabel(value: string): string {
  if (value === OPEN) return 'Open';
  return value
    .split(',')
    .map((s) => (s in STATUS_LABEL ? STATUS_LABEL[s as LeadStatus] : s))
    .join(' or ');
}

function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <li className="inline-flex items-center gap-1 rounded-full border border-brand-200 bg-brand-50 py-1 pr-1 pl-3 text-sm font-medium text-brand-800">
      {label}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove filter: ${label}`}
        className="grid size-6 place-items-center rounded-full text-brand-700 hover:bg-brand-100"
      >
        <CloseIcon className="size-3.5" />
      </button>
    </li>
  );
}

/** Admin Leads (PRD 4.5 LEAD-*): every filter in the URL, chips, sortable table, lead drawer. */
export function AdminLeadsPage() {
  const { state } = useAuth();
  const sources = state.status === 'authenticated' ? state.user.tenant.leadSources : [];
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);
  const [searchInput, setSearchInput] = useState(filters.search ?? '');
  const search = useDebounced(searchInput.trim());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [assignTo, setAssignTo] = useState('');
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [creating, setCreating] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [exporting, setExporting] = useState(false);
  const agents = useActiveAgents();
  const assign = useAssignLeads();
  // One person at a time: the current owner, or a report's owner at contact / when closed.
  const personId = filters.agent ?? filters.contactOwner ?? filters.closedOwner;
  const agentInList = agents.data?.find((a) => a.id === personId);
  const agentLookup = useTeamMember(
    personId && personId !== 'unassigned' && agents.data && !agentInList ? personId : null,
  );
  const leads = useLeads(toLeadQuery(filters));

  const update = (changes: Partial<Record<FilterKey | 'page' | 'sort', string | null>>) => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        if (!('page' in changes)) next.delete('page');
        return next;
      },
      { replace: true },
    );
    setSelected(new Set());
  };

  // Push the debounced search into the URL (and back to page 1).
  const urlSearch = filters.search ?? '';
  useEffect(() => {
    if (search === urlSearch) return;
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (search) next.set('search', search);
        else next.delete('search');
        next.delete('page');
        return next;
      },
      { replace: true },
    );
  }, [search, urlSearch, setParams]);

  const view: View = filters.recentNote
    ? 'recentNote'
    : VIEWS.some((v) => v.id === filters.flags)
      ? (filters.flags as View)
      : 'all';

  const exportCsv = async () => {
    setMessage(null);
    setExporting(true);
    try {
      const query: Partial<ReturnType<typeof toLeadQuery>> = toLeadQuery(filters);
      delete query.page;
      delete query.limit;
      await downloadLeadsCsv(query);
    } catch (error) {
      setMessage({ tone: 'error', text: toApiError(error).message });
    } finally {
      setExporting(false);
    }
  };

  const agentName =
    personId === 'unassigned'
      ? 'Unassigned'
      : (agentInList?.name ?? agentLookup.data?.name ?? 'Selected agent');

  const chips: { key: string; label: string; clear: Partial<Record<FilterKey, null>> }[] = [];
  if (filters.search)
    chips.push({ key: 'search', label: `Search: ${filters.search}`, clear: { search: null } });
  if (filters.status)
    chips.push({
      key: 'status',
      label: `Status: ${statusLabel(filters.status)}`,
      clear: { status: null },
    });
  if (filters.reached)
    chips.push({
      key: 'reached',
      label: `Reached ${STATUS_LABEL[filters.reached]}`,
      clear: { reached: null },
    });
  if (filters.agent)
    chips.push({ key: 'agent', label: `Agent: ${agentName}`, clear: { agent: null } });
  if (filters.contactOwner)
    chips.push({
      key: 'contactOwner',
      label: `Owner at first contact: ${agentName}`,
      clear: { contactOwner: null },
    });
  if (filters.closedOwner)
    chips.push({
      key: 'closedOwner',
      label: `Owner when closed: ${agentName}`,
      clear: { closedOwner: null },
    });
  if (filters.source)
    chips.push({ key: 'source', label: `Source: ${filters.source}`, clear: { source: null } });
  if (filters.lostReason)
    chips.push({
      key: 'lostReason',
      label: `Lost reason: ${filters.lostReason}`,
      clear: { lostReason: null },
    });
  if (filters.from || filters.to) {
    const range = { from: filters.from ?? filters.to ?? '', to: filters.to ?? filters.from ?? '' };
    chips.push({
      key: 'date',
      label: `${filters.dateField === 'closedAt' ? 'Closed' : 'Created'} ${formatRangeShort(range)}`,
      clear: { from: null, to: null, dateField: null },
    });
  }
  if (filters.flags)
    chips.push({
      key: 'flags',
      label: filters.flags
        .split(',')
        .map((f) => FLAG_LABEL[f] ?? f)
        .join(', '),
      clear: { flags: null },
    });

  if (filters.recentNote)
    chips.push({
      key: 'recentNote',
      label: 'Notes in the last 24 hours',
      clear: { recentNote: null },
    });

  const rows = leads.data?.data ?? [];
  const total = leads.data?.pagination.total;

  const bulkAssign = async () => {
    setMessage(null);
    try {
      const result = await assign.mutateAsync({ leadIds: [...selected], agentId: assignTo });
      const plural = (n: number) => `${String(n)} lead${n === 1 ? '' : 's'}`;
      if (assignTo === 'auto') {
        const split = result.perAgent.map((p) => `${p.name} ${String(p.count)}`).join(', ');
        setMessage({
          tone: 'success',
          text: `${plural(result.assigned)} shared round-robin (${split}).${result.leftover ? ` ${plural(result.leftover)} left as they were: every agent is away or at their cap.` : ''}`,
        });
      } else {
        const name = agents.data?.find((a) => a.id === assignTo)?.name ?? 'the agent';
        setMessage({
          tone: 'success',
          text: `${plural(result.assigned)} assigned to ${name}${result.unchanged ? ` (${String(result.unchanged)} already theirs)` : ''}.`,
        });
      }
      setSelected(new Set());
      setAssignTo('');
    } catch (err) {
      setMessage({ tone: 'error', text: toApiError(err).message });
    }
  };

  const statusOptions: { value: string; label: string }[] = [
    { value: OPEN, label: 'Open' },
    ...STATUS_ORDER.map((s) => ({ value: s, label: STATUS_LABEL[s] })),
  ];
  if (filters.status && !statusOptions.some((o) => o.value === filters.status)) {
    statusOptions.push({ value: filters.status, label: statusLabel(filters.status) });
  }
  const sourceOptions =
    filters.source && !sources.includes(filters.source) ? [...sources, filters.source] : sources;

  return (
    <section className="space-y-6">
      <PageHeader
        title="Leads"
        description={
          total === undefined
            ? 'Every lead in your business.'
            : `${total.toLocaleString('en-IN')} lead${total === 1 ? '' : 's'}${chips.length ? ' match these filters' : ' in your business'}.`
        }
        actions={
          <div className="flex gap-2">
            <Button
              variant="secondary"
              loading={exporting}
              disabled={total === 0}
              onClick={() => void exportCsv()}
              title="Download the leads matching these filters as a CSV file"
            >
              <DownloadIcon className="size-4" />
              Export CSV
            </Button>
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              <PlusIcon className="size-4" />
              New lead
            </Button>
          </div>
        }
      />

      <div className="space-y-2">
        <Tabs
          label="Lead views"
          tabs={VIEWS}
          value={view}
          onChange={(id) => {
            if (id === 'recentNote') {
              update({ flags: null, recentNote: 'true', sort: 'latestNote' });
            } else {
              update({
                flags: id === 'all' ? null : id,
                recentNote: null,
                sort: filters.sort === 'latestNote' ? null : filters.sort,
              });
            }
          }}
        />
        {VIEW_HINT[view] && <p className="text-sm text-gray-600">{VIEW_HINT[view]}</p>}
      </div>

      <Panel as="div">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-gray-500" />
            <label htmlFor="lead-search" className="sr-only">
              Search
            </label>
            <input
              id="lead-search"
              type="search"
              placeholder="Search name, email, city or phone"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
              }}
              className="block min-h-10 w-full rounded-lg border border-gray-300 bg-white pr-3 pl-9 text-base placeholder:text-gray-500 sm:text-sm"
            />
          </div>
          <Button
            variant="secondary"
            className="lg:hidden"
            aria-expanded={showFilters}
            onClick={() => {
              setShowFilters((s) => !s);
            }}
          >
            <FilterIcon className="size-4" />
            Filters
          </Button>
        </div>
        <div
          className={`${showFilters ? 'grid' : 'hidden'} mt-3 gap-3 sm:grid-cols-2 lg:grid lg:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.4fr)_minmax(0,0.8fr)]`}
        >
          <SelectField
            label="Status"
            value={filters.status ?? ''}
            onChange={(e) => {
              update({ status: e.target.value || null });
            }}
          >
            <option value="">All statuses</option>
            {statusOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Agent"
            value={filters.agent ?? ''}
            onChange={(e) => {
              update({ agent: e.target.value || null });
            }}
          >
            <option value="">Anyone</option>
            <option value="unassigned">Unassigned</option>
            {(agents.data ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
            {filters.agent && filters.agent !== 'unassigned' && !agentInList && (
              <option value={filters.agent}>{agentName}</option>
            )}
          </SelectField>
          <SelectField
            label="Source"
            value={filters.source ?? ''}
            onChange={(e) => {
              update({ source: e.target.value || null });
            }}
          >
            <option value="">Any source</option>
            {sourceOptions.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Flag"
            value={filters.flags ?? ''}
            onChange={(e) => {
              update({ flags: e.target.value || null });
            }}
          >
            <option value="">Any</option>
            {Object.entries(FLAG_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </SelectField>
          <DateRangePicker
            label="Date"
            align="right"
            value={filters.from && filters.to ? { from: filters.from, to: filters.to } : null}
            onChange={(r) => {
              update({ from: r.from, to: r.to, dateField: filters.dateField });
            }}
            onClear={() => {
              update({ from: null, to: null, dateField: null });
            }}
          />
          <SelectField
            label="Date is"
            value={filters.dateField}
            onChange={(e) => {
              update({ dateField: e.target.value === 'closedAt' ? 'closedAt' : null });
            }}
          >
            <option value="createdAt">Created</option>
            <option value="closedAt">Closed</option>
          </SelectField>
        </div>
      </Panel>

      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <ul aria-label="Active filters" className="flex flex-wrap gap-2">
            {chips.map((c) => (
              <Chip
                key={c.key}
                label={c.label}
                onRemove={() => {
                  if (c.key === 'search') setSearchInput('');
                  update(c.clear);
                }}
              />
            ))}
          </ul>
          <button
            type="button"
            onClick={() => {
              setSearchInput('');
              setParams(
                (prev) => {
                  const next = new URLSearchParams();
                  const sort = prev.get('sort');
                  if (sort) next.set('sort', sort);
                  return next;
                },
                { replace: true },
              );
            }}
            className="rounded px-1 text-sm font-semibold text-brand-700 hover:underline"
          >
            Clear all
          </button>
        </div>
      )}

      {message && <Alert tone={message.tone}>{message.text}</Alert>}

      {selected.size > 0 && (
        <div className="sticky top-16 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-brand-200 bg-brand-50 p-3 md:top-4">
          <span className="text-sm font-semibold text-brand-900">{selected.size} selected</span>
          <SelectField
            label="Assign selected to"
            hideLabel
            value={assignTo}
            onChange={(e) => {
              setAssignTo(e.target.value);
            }}
          >
            <option value="">Assign to…</option>
            <option value="auto">Auto: round-robin</option>
            {(agents.data ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.openLeads} open)
              </option>
            ))}
          </SelectField>
          <Button
            disabled={assignTo === ''}
            loading={assign.isPending}
            onClick={() => void bulkAssign()}
          >
            Assign
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setSelected(new Set());
            }}
          >
            Clear
          </Button>
        </div>
      )}

      <Panel bodyClassName="" as="div">
        {leads.isPending ? (
          <div className="p-4">
            <SkeletonBlock label="Loading leads" rows={8} />
          </div>
        ) : leads.isError ? (
          <ErrorState error={leads.error} onRetry={() => void leads.refetch()} />
        ) : rows.length === 0 ? (
          chips.length > 0 ? (
            <EmptyState title="No leads match these filters" icon={<FilterIcon />}>
              Remove a filter above, or clear them all.
            </EmptyState>
          ) : (
            <EmptyState
              title="No leads yet"
              icon={<InboxIcon />}
              action={
                <Button
                  onClick={() => {
                    setCreating(true);
                  }}
                >
                  Add a lead
                </Button>
              }
            >
              Add one by hand, or import a CSV from the Imports page.
            </EmptyState>
          )
        ) : (
          <div className={leads.isPlaceholderData ? 'opacity-60 transition-opacity' : ''}>
            <LeadsTable
              leads={rows}
              sort={filters.sort}
              onSort={(sort: LeadSort) => {
                update({ sort: sort === 'newest' ? null : sort });
              }}
              selection={{
                selected,
                toggle: (id) => {
                  setSelected((prev) => {
                    const next = new Set(prev);
                    if (next.has(id)) next.delete(id);
                    else next.add(id);
                    return next;
                  });
                },
                setAll: (ids) => {
                  setSelected(new Set(ids));
                },
              }}
            />
          </div>
        )}
      </Panel>

      {leads.data && (
        <Pagination
          page={leads.data.pagination.page}
          totalPages={leads.data.pagination.totalPages}
          total={leads.data.pagination.total}
          onPage={(p) => {
            update({ page: p > 1 ? String(p) : null });
          }}
        />
      )}

      <LeadDrawer />
      <LeadFormDialog
        open={creating}
        leadHref={(id) => `/admin/leads${withLead(params, id)}`}
        onClose={() => {
          setCreating(false);
        }}
      />
    </section>
  );
}

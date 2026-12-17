import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { PlusIcon } from '../../../components/icons';
import { Alert } from '../../../components/ui/Alert';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Pagination } from '../../../components/ui/Pagination';
import { SelectField } from '../../../components/ui/SelectField';
import { Spinner } from '../../../components/ui/Spinner';
import { TextField } from '../../../components/ui/TextField';
import { toApiError } from '../../../lib/api/errors';
import { formatPhone, formatRelative } from '../../../lib/format';
import { useActiveAgents } from '../../team/api';
import { useAssignLeads, useLeads } from '../api';
import { LeadFormDialog } from '../components/LeadFormDialog';
import { StatusBadge } from '../components/StatusBadge';
import { STATUS_LABEL } from '../rules';
import type { LeadQuery, LeadStatus } from '../types';
import { useDebounced } from '../useDebounced';

const FILTER_KEYS = ['status', 'source', 'assignedTo', 'flags', 'search'] as const;
const FLAG_LABEL = { needsAssignment: 'Needs assignment', overdue: 'Overdue', stale: 'Stale' };

/** Admin Leads (PRD 4.5 LEAD-*): filters in the URL, bulk assign, create. */
export function AdminLeadsPage() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [searchInput, setSearchInput] = useState(params.get('search') ?? '');
  const search = useDebounced(searchInput.trim());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [assignTo, setAssignTo] = useState('');
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [creating, setCreating] = useState(false);
  const agents = useActiveAgents();
  const assign = useAssignLeads();

  const query: LeadQuery = { page, limit: 25 };
  for (const key of FILTER_KEYS) {
    const value = key === 'search' ? search : params.get(key);
    if (value) query[key] = value;
  }
  const leads = useLeads(query);

  const setFilter = (key: (typeof FILTER_KEYS)[number] | 'page', value: string) => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        if (key !== 'page') next.delete('page');
        return next;
      },
      { replace: true },
    );
    setSelected(new Set());
  };

  // Push the debounced search into the URL (and back to page 1).
  const urlSearch = params.get('search') ?? '';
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

  const rows = leads.data?.data ?? [];
  const allSelected = rows.length > 0 && rows.every((l) => selected.has(l.id));
  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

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

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Leads</h1>
          <p className="text-sm text-slate-600">Every lead in your business.</p>
        </div>
        <Button
          onClick={() => {
            setCreating(true);
          }}
        >
          <PlusIcon className="size-4" />
          New lead
        </Button>
      </div>

      <div className="grid gap-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200 sm:grid-cols-2 lg:grid-cols-5">
        <TextField
          label="Search"
          placeholder="Name, email, city or phone"
          value={searchInput}
          onChange={(e) => {
            setSearchInput(e.target.value);
          }}
          className="lg:col-span-1"
        />
        <SelectField
          label="Status"
          value={params.get('status') ?? ''}
          onChange={(e) => {
            setFilter('status', e.target.value);
          }}
        >
          <option value="">All statuses</option>
          <option value="new,contacted,qualified">Open</option>
          {(Object.keys(STATUS_LABEL) as LeadStatus[]).map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Assigned to"
          value={params.get('assignedTo') ?? ''}
          onChange={(e) => {
            setFilter('assignedTo', e.target.value);
          }}
        >
          <option value="">Anyone</option>
          <option value="unassigned">Unassigned</option>
          {(agents.data ?? []).map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </SelectField>
        <TextField
          label="Source"
          value={params.get('source') ?? ''}
          onChange={(e) => {
            setFilter('source', e.target.value);
          }}
        />
        <SelectField
          label="Flag"
          value={params.get('flags') ?? ''}
          onChange={(e) => {
            setFilter('flags', e.target.value);
          }}
        >
          <option value="">Any</option>
          {Object.entries(FLAG_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
      </div>

      {message && <Alert tone={message.tone}>{message.text}</Alert>}

      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-brand-50 p-3 ring-1 ring-brand-200">
          <span className="text-sm font-medium text-brand-900">{selected.size} selected</span>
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

      {leads.isPending ? (
        <div role="status" className="flex justify-center py-12 text-brand-600">
          <Spinner className="size-6" />
          <span className="sr-only">Loading leads</span>
        </div>
      ) : leads.isError ? (
        <Alert tone="error">{toApiError(leads.error).message}</Alert>
      ) : rows.length === 0 ? (
        <p className="rounded-2xl bg-white p-8 text-center text-sm text-slate-600 ring-1 ring-slate-200">
          No leads match these filters.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-slate-50 text-xs font-medium tracking-wide text-slate-500 uppercase">
                <tr>
                  <th className="w-10 px-4 py-3">
                    <input
                      type="checkbox"
                      aria-label="Select all on this page"
                      checked={allSelected}
                      onChange={() => {
                        setSelected(allSelected ? new Set() : new Set(rows.map((l) => l.id)));
                      }}
                    />
                  </th>
                  <th className="px-4 py-3">Lead</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Source</th>
                  <th className="px-4 py-3">Assigned to</th>
                  <th className="px-4 py-3">Last activity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {rows.map((lead) => (
                  <tr key={lead.id} className={selected.has(lead.id) ? 'bg-brand-50/50' : ''}>
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${lead.name}`}
                        checked={selected.has(lead.id)}
                        onChange={() => {
                          toggle(lead.id);
                        }}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        to={`/admin/leads/${lead.id}`}
                        className="font-medium text-slate-900 hover:text-brand-700 hover:underline"
                      >
                        {lead.name}
                      </Link>
                      <p className="text-slate-500">{formatPhone(lead.phoneE164) || lead.email}</p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        <StatusBadge status={lead.status} />
                        {lead.flags.needsAssignment && <Badge tone="amber">Needs assignment</Badge>}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-700">{lead.source ?? '—'}</td>
                    <td className="px-4 py-3 text-slate-700">
                      {lead.assignee?.name ?? <span className="text-slate-400">Unassigned</span>}
                    </td>
                    <td className="px-4 py-3 text-slate-500">
                      {formatRelative(lead.lastActivityAt ?? lead.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            page={leads.data.pagination.page}
            totalPages={leads.data.pagination.totalPages}
            total={leads.data.pagination.total}
            onPage={(p) => {
              setFilter('page', String(p));
            }}
          />
        </>
      )}

      <LeadFormDialog
        open={creating}
        detailBasePath="/admin/leads"
        onClose={() => {
          setCreating(false);
        }}
      />
    </section>
  );
}

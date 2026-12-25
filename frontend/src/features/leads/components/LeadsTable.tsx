// The admin leads table (Leads page and Agent page): status, agent, last activity, next
// follow-up. Clicking a lead opens the drawer (?lead=<id>) and keeps the other filters.
import { Link, useSearchParams } from 'react-router';
import { Avatar } from '../../../components/ui/Avatar';
import { Badge } from '../../../components/ui/Badge';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { SortableTh, TableShell, TD, TH } from '../../../components/ui/Table';
import { formatDate, formatPhone, formatRelative } from '../../../lib/format';
import type { Lead, LeadSort } from '../types';
import { LeadFlags } from './LeadFlags';
import { NoteButton } from './NoteButton';
import { withLead } from '../urlFilters';

/** Column → [ascending sort, descending sort]. */
const COLUMN_SORTS = {
  name: ['name', 'nameDesc'],
  activity: ['leastRecentActivity', 'recentActivity'],
  followUp: ['followUp', 'followUpLatest'],
  created: ['oldest', 'newest'],
} as const satisfies Record<string, readonly [LeadSort, LeadSort]>;
type Column = keyof typeof COLUMN_SORTS;

function direction(column: Column, sort: LeadSort): 'asc' | 'desc' | null {
  const [asc, desc] = COLUMN_SORTS[column];
  return sort === asc ? 'asc' : sort === desc ? 'desc' : null;
}

function FollowUp({ at }: { at: string | null }) {
  if (!at) return <span className="text-gray-400">—</span>;
  const overdue = new Date(at) < new Date();
  return (
    <span className={overdue ? 'font-semibold text-status-lost-text' : 'text-gray-700'}>
      {overdue && <span className="sr-only">Overdue: </span>}
      {formatRelative(at)}
    </span>
  );
}

function Agent({ lead }: { lead: Lead }) {
  if (!lead.assignee) return <span className="text-gray-500">Unassigned</span>;
  return (
    <span className="flex items-center gap-2">
      <Avatar name={lead.assignee.name} size="xs" />
      <span className="truncate">{lead.assignee.name}</span>
    </span>
  );
}

export function LeadsTable({
  leads,
  sort,
  onSort,
  selection,
  showAgent = true,
}: {
  leads: Lead[];
  sort: LeadSort;
  onSort?: (sort: LeadSort) => void;
  /** Checkboxes for bulk actions (Leads page). */
  selection?: {
    selected: Set<string>;
    toggle: (id: string) => void;
    setAll: (ids: string[]) => void;
  };
  showAgent?: boolean;
}) {
  const [params] = useSearchParams();
  const href = (id: string) => withLead(params, id);
  const allSelected =
    selection !== undefined && leads.length > 0 && leads.every((l) => selection.selected.has(l.id));

  const header = (label: string, column: Column, align: 'left' | 'right' = 'left') =>
    onSort ? (
      <SortableTh
        label={label}
        align={align}
        active={direction(column, sort)}
        onSort={() => {
          const [asc, desc] = COLUMN_SORTS[column];
          // First click on a date column shows the latest first; names start A–Z.
          const current = direction(column, sort);
          onSort(
            current === null ? (column === 'name' ? asc : desc) : current === 'asc' ? desc : asc,
          );
        }}
      />
    ) : (
      <th scope="col" className={TH}>
        {label}
      </th>
    );

  return (
    <>
      {/* Phones: cards */}
      <ul className="divide-y divide-gray-100 md:hidden" aria-label="Leads">
        {leads.map((lead) => (
          <li key={lead.id} className="flex gap-3 px-4 py-3">
            {selection && (
              <label className="-m-3.5 grid size-11 shrink-0 cursor-pointer place-items-center pt-2">
                <input
                  type="checkbox"
                  className="size-4 accent-brand-600"
                  aria-label={`Select ${lead.name}`}
                  checked={selection.selected.has(lead.id)}
                  onChange={() => {
                    selection.toggle(lead.id);
                  }}
                />
              </label>
            )}
            <div className="min-w-0 flex-1">
              <Link to={href(lead.id)} className="block rounded-lg">
                <div className="flex items-start justify-between gap-2">
                  <p className="truncate font-semibold text-gray-900">{lead.name}</p>
                  <StatusBadge status={lead.status} />
                </div>
                <p className="truncate text-sm text-gray-500 tabular-nums">
                  {formatPhone(lead.phoneE164) || lead.email}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
                  {showAgent && <Agent lead={lead} />}
                  {lead.nextFollowUpAt && (
                    <span>
                      Follow-up <FollowUp at={lead.nextFollowUpAt} />
                    </span>
                  )}
                  <span>Active {formatRelative(lead.lastActivityAt ?? lead.createdAt)}</span>
                </div>
              </Link>
              {lead.lastNote && (
                <div className="mt-2">
                  <NoteButton note={lead.lastNote} leadHref={href(lead.id)} />
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>

      {/* Desktop: table */}
      <div className="hidden md:block">
        <TableShell minWidth={showAgent ? 880 : 760} label="Leads">
          <thead className="border-b border-gray-100 bg-gray-50/70">
            <tr>
              {selection && (
                <th scope="col" className="w-10 px-4 py-2.5">
                  <input
                    type="checkbox"
                    className="size-4 accent-brand-600"
                    aria-label="Select all on this page"
                    checked={allSelected}
                    onChange={() => {
                      selection.setAll(allSelected ? [] : leads.map((l) => l.id));
                    }}
                  />
                </th>
              )}
              {header('Lead', 'name')}
              <th scope="col" className={TH}>
                Status
              </th>
              {showAgent && (
                <th scope="col" className={TH}>
                  Agent
                </th>
              )}
              <th scope="col" className={TH}>
                Source
              </th>
              {header('Last activity', 'activity')}
              {header('Next follow-up', 'followUp')}
              {header('Created', 'created')}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {leads.map((lead) => (
              <tr
                key={lead.id}
                className={
                  selection?.selected.has(lead.id) ? 'bg-brand-50/60' : 'hover:bg-gray-50/70'
                }
              >
                {selection && (
                  <td className="px-4 py-3">
                    <input
                      type="checkbox"
                      className="size-4 accent-brand-600"
                      aria-label={`Select ${lead.name}`}
                      checked={selection.selected.has(lead.id)}
                      onChange={() => {
                        selection.toggle(lead.id);
                      }}
                    />
                  </td>
                )}
                <td className={TD}>
                  <div className="flex items-center gap-2">
                    <Link
                      to={href(lead.id)}
                      className="font-semibold text-gray-900 hover:text-brand-700 hover:underline"
                    >
                      {lead.name}
                    </Link>
                    <NoteButton note={lead.lastNote} leadHref={href(lead.id)} />
                  </div>
                  <p className="whitespace-nowrap text-gray-500 tabular-nums">
                    {formatPhone(lead.phoneE164) || lead.email}
                  </p>
                </td>
                <td className={TD}>
                  <div className="flex flex-wrap gap-1">
                    <StatusBadge status={lead.status} />
                    {lead.flags.needsAssignment && <Badge tone="amber">Needs assignment</Badge>}
                    <LeadFlags flags={lead.flags} />
                  </div>
                </td>
                {showAgent && (
                  <td className={`${TD} max-w-44 text-gray-700`}>
                    <Agent lead={lead} />
                  </td>
                )}
                <td className={`${TD} text-gray-700`}>
                  {lead.source ?? <span className="text-gray-400">—</span>}
                </td>
                <td className={`${TD} whitespace-nowrap text-gray-600`}>
                  {lead.lastActivityAt ? (
                    formatRelative(lead.lastActivityAt)
                  ) : (
                    <span className="text-gray-400">—</span>
                  )}
                </td>
                <td className={`${TD} whitespace-nowrap`}>
                  <FollowUp at={lead.nextFollowUpAt} />
                </td>
                <td className={`${TD} whitespace-nowrap text-gray-600 tabular-nums`}>
                  {formatDate(lead.createdAt)}
                </td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      </div>
    </>
  );
}

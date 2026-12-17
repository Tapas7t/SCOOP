import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ArrowLeftIcon, MailIcon, PhoneIcon } from '../../components/icons';
import { Avatar } from '../../components/ui/Avatar';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState, ErrorState } from '../../components/ui/EmptyState';
import { Panel } from '../../components/ui/Panel';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import { toApiError } from '../../lib/api/errors';
import { formatRange } from '../../lib/dateRange';
import { formatDate, formatPhone, formatRelative } from '../../lib/format';
import { useAuth } from '../auth/authContext';
import { useReportSummary } from '../dashboard/api';
import { type Range, useRangeParam } from '../dashboard/drillDown';
import {
  DateRangeControl,
  PipelinePanel,
  ReportSkeleton,
  SummaryStrip,
} from '../dashboard/ReportParts';
import { useLeads } from '../leads/api';
import { useSettings } from '../settings/api';
import { LeadDrawer } from '../leads/components/LeadDrawer';
import { LeadsTable } from '../leads/components/LeadsTable';
import { describeActivity } from '../leads/describeActivity';
import type { Activity, LeadSort } from '../leads/types';
import { withLead } from '../leads/urlFilters';
import { type MemberActivity, useMemberActivity, useTeamMember } from './api';
import { DeactivateDialog } from './DeactivateDialog';
import { EditMemberDialog } from './EditMemberDialog';
import type { TeamMember } from './types';

const STATUS_TONE = { active: 'green', invited: 'amber', deactivated: 'slate' } as const;

function Header({ member, cap }: { member: TeamMember; cap: number | null }) {
  const [editing, setEditing] = useState(false);
  const [deactivating, setDeactivating] = useState(false);
  return (
    <Panel as="div" bodyClassName="p-4 md:p-6">
      <div className="flex flex-col gap-5 md:flex-row md:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-4">
          <Avatar name={member.name} size="lg" />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight text-gray-900">{member.name}</h1>
              <Badge tone={member.role === 'admin' ? 'violet' : 'blue'}>
                {member.role === 'admin' ? 'Admin' : 'Agent'}
              </Badge>
              <Badge tone={STATUS_TONE[member.status]}>
                {member.status === 'active'
                  ? 'Active'
                  : member.status === 'invited'
                    ? 'Invited'
                    : 'Deactivated'}
              </Badge>
              {member.status === 'active' && member.role === 'agent' && (
                <Badge tone={member.availability === 'away' ? 'amber' : 'green'}>
                  {member.availability === 'away' ? 'Away' : 'Available'}
                </Badge>
              )}
            </div>
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-600">
              <a
                href={`mailto:${member.email}`}
                className="inline-flex items-center gap-1.5 hover:text-brand-700"
              >
                <MailIcon className="size-4" />
                {member.email}
              </a>
              {member.phone && (
                <a
                  href={`tel:${member.phone}`}
                  className="inline-flex items-center gap-1.5 tabular-nums hover:text-brand-700"
                >
                  <PhoneIcon className="size-4" />
                  {formatPhone(member.phone)}
                </a>
              )}
            </p>
          </div>
        </div>
        {member.role === 'agent' && (
          <dl className="flex gap-6 text-sm md:border-l md:border-gray-100 md:pl-6">
            <div>
              <dt className="text-gray-500">Open leads</dt>
              <dd className="text-xl font-bold text-gray-900 tabular-nums">{member.openLeads}</dd>
            </div>
            <div>
              <dt className="text-gray-500">Lead cap</dt>
              <dd className="text-xl font-bold text-gray-900 tabular-nums">
                {member.leadCap ?? cap ?? '—'}
                <span className="ml-1 text-xs font-medium text-gray-500">
                  {member.leadCap === null ? (cap === null ? 'no cap' : 'default') : 'own cap'}
                </span>
              </dd>
            </div>
            <div>
              <dt className="text-gray-500">Joined</dt>
              <dd className="font-semibold text-gray-900">{formatDate(member.createdAt)}</dd>
            </div>
          </dl>
        )}
        {member.status !== 'deactivated' && (
          <div className="flex gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setEditing(true);
              }}
            >
              Edit
            </Button>
            <Button
              variant="ghost"
              className="text-status-lost-text hover:bg-status-lost-soft"
              onClick={() => {
                setDeactivating(true);
              }}
            >
              Deactivate
            </Button>
          </div>
        )}
      </div>
      {editing && (
        <EditMemberDialog
          member={member}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
      {deactivating && (
        <DeactivateDialog
          member={member}
          onClose={() => {
            setDeactivating(false);
          }}
        />
      )}
    </Panel>
  );
}

function Stats({
  member,
  range,
  setRange,
}: {
  member: TeamMember;
  range: Range;
  setRange: (r: Range) => void;
}) {
  const { state } = useAuth();
  const currency = state.status === 'authenticated' ? state.user.tenant.currency : 'INR';
  const report = useReportSummary(range, member.id);
  return (
    <section aria-labelledby="agent-stats" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="agent-stats" className="text-xl font-semibold text-gray-900">
            Results
          </h2>
          <p className="text-sm text-gray-600">
            Leads assigned to {member.name} and created {formatRange(range)}.
          </p>
        </div>
        <DateRangeControl range={range} onChange={setRange} />
      </div>
      {!report.data ? (
        report.isError ? (
          <Panel>
            <ErrorState error={report.error} onRetry={() => void report.refetch()} />
          </Panel>
        ) : (
          <ReportSkeleton />
        )
      ) : (
        <div className={`space-y-4 ${report.isPlaceholderData ? 'opacity-60' : ''}`}>
          <SummaryStrip data={report.data} range={range} currency={currency} agent={member.id} />
          <PipelinePanel data={report.data} range={range} agent={member.id} />
        </div>
      )}
    </section>
  );
}

function TheirLeads({ member }: { member: TeamMember }) {
  const [sort, setSort] = useState<LeadSort>('recentActivity');
  const [page, setPage] = useState(1);
  const leads = useLeads({ page, limit: 10, assignedTo: member.id, sort });
  const data = leads.data;
  return (
    <Panel
      title="Their leads"
      description={data ? `${data.pagination.total.toLocaleString('en-IN')} in total` : undefined}
      actions={
        <Link
          to={`/admin/leads?agent=${member.id}`}
          className="rounded text-sm font-semibold text-brand-700 hover:underline"
        >
          Open in Leads
        </Link>
      }
      bodyClassName=""
    >
      {leads.isPending ? (
        <div className="p-4">
          <SkeletonBlock label="Loading their leads" rows={5} />
        </div>
      ) : leads.isError ? (
        <ErrorState error={leads.error} onRetry={() => void leads.refetch()} />
      ) : data?.data.length === 0 ? (
        <EmptyState title="No leads assigned">
          {member.status === 'active'
            ? 'Assign leads from the Leads page, or let round-robin share new ones.'
            : 'Only active agents get leads.'}
        </EmptyState>
      ) : data ? (
        <>
          <LeadsTable
            leads={data.data}
            sort={sort}
            showAgent={false}
            onSort={(s) => {
              setSort(s);
              setPage(1);
            }}
          />
          {data.pagination.totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-gray-100 px-4 py-3 text-sm">
              <Button
                variant="secondary"
                size="sm"
                disabled={page <= 1}
                onClick={() => {
                  setPage((p) => p - 1);
                }}
              >
                Previous
              </Button>
              <span className="text-gray-600 tabular-nums">
                Page {page} of {data.pagination.totalPages}
              </span>
              <Button
                variant="secondary"
                size="sm"
                disabled={page >= data.pagination.totalPages}
                onClick={() => {
                  setPage((p) => p + 1);
                }}
              >
                Next
              </Button>
            </div>
          )}
        </>
      ) : null}
    </Panel>
  );
}

function RecentActivity({ member }: { member: TeamMember }) {
  const { state } = useAuth();
  const currency = state.status === 'authenticated' ? state.user.tenant.currency : 'INR';
  const [params] = useSearchParams();
  const activity = useMemberActivity(member.id, 12);
  const line = (a: MemberActivity) =>
    describeActivity(
      {
        id: a.id,
        type: a.type as Activity['type'],
        payload: a.payload,
        actor: { id: member.id, name: member.name },
        fromUser: null,
        toUser: null,
        createdAt: a.createdAt,
      },
      currency,
    );
  return (
    <Panel title="Recent activity" description="What they did most recently.">
      {activity.isPending ? (
        <SkeletonBlock label="Loading activity" rows={4} />
      ) : activity.isError ? (
        <ErrorState error={activity.error} onRetry={() => void activity.refetch()} />
      ) : activity.data.length === 0 ? (
        <p className="py-6 text-center text-sm text-gray-500">Nothing yet.</p>
      ) : (
        <ol className="grid gap-x-8 gap-y-4 md:grid-cols-2 xl:grid-cols-3">
          {activity.data.map((a) => (
            <li key={a.id} className="relative border-l-2 border-gray-200 pl-4">
              <span
                aria-hidden="true"
                className="absolute top-1.5 -left-[5px] size-2 rounded-full bg-brand-600"
              />
              {a.lead && !a.lead.deleted ? (
                <Link
                  to={withLead(params, a.lead.id)}
                  className="text-sm font-semibold text-gray-900 hover:text-brand-700 hover:underline"
                >
                  {a.lead.name}
                </Link>
              ) : (
                <p className="text-sm font-semibold text-gray-500">
                  {a.lead?.name ?? 'A lead'} (deleted)
                </p>
              )}
              <p className="text-sm text-gray-600">{line(a)}</p>
              <p className="text-xs text-gray-500">{formatRelative(a.createdAt)}</p>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

/** Admin's view of one team member (/admin/team/:id). */
export function AgentPage() {
  const { id = '' } = useParams();
  const member = useTeamMember(id);
  const [range, setRange] = useRangeParam();
  const settings = useSettings();
  const cap = settings.data?.openLeadCap ?? null;

  const back = (
    <Link
      to="/admin/team"
      className="inline-flex items-center gap-1 rounded text-sm font-semibold text-gray-600 hover:text-gray-900"
    >
      <ArrowLeftIcon className="size-4" />
      Team
    </Link>
  );

  const notOnTeam = (
    <div className="space-y-4">
      {back}
      <Panel>
        <p role="alert" className="py-8 text-center text-sm text-gray-600">
          This person isn't on your team.
        </p>
      </Panel>
    </div>
  );
  if (!/^[0-9a-f]{24}$/i.test(id)) return notOnTeam;
  if (member.isPending) {
    return (
      <div className="space-y-4">
        {back}
        <Panel>
          <SkeletonBlock label="Loading team member" rows={2} />
        </Panel>
        <ReportSkeleton />
      </div>
    );
  }
  if (member.isError) {
    return (
      <div className="space-y-4">
        {back}
        <Panel>
          {toApiError(member.error).status === 404 ? (
            <p role="alert" className="py-8 text-center text-sm text-gray-600">
              This person isn't on your team.
            </p>
          ) : (
            <ErrorState error={member.error} onRetry={() => void member.refetch()} />
          )}
        </Panel>
      </div>
    );
  }

  const m = member.data;
  return (
    <section className="space-y-6">
      {back}
      <Header member={m} cap={cap} />
      {m.role === 'agent' ? (
        <>
          <Stats member={m} range={range} setRange={setRange} />
          <div className="space-y-6">
            <TheirLeads member={m} />
            <RecentActivity member={m} />
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-gray-600">
            Admins don't get leads, so there are no results to show.
          </p>
          <RecentActivity member={m} />
        </>
      )}
      <LeadDrawer />
    </section>
  );
}

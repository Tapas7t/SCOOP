import { useState } from 'react';
import { Link } from 'react-router';
import { Avatar } from '../../components/ui/Avatar';
import { ErrorState } from '../../components/ui/EmptyState';
import { PageHeader } from '../../components/ui/Panel';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Pagination } from '../../components/ui/Pagination';
import { formatPhone } from '../../lib/format';
import { useAuth } from '../auth/authContext';
import { useTeam } from './api';
import { DeactivateDialog } from './DeactivateDialog';
import { EditMemberDialog } from './EditMemberDialog';
import { AddMemberDialog } from './AddMemberDialog';
import { LeadCapCard } from './LeadCapCard';
import type { TeamMember } from './types';
import { EditIcon, UserOffIcon, UserPlusIcon } from '../../components/icons';

const STATUS_TONE = { active: 'green', invited: 'amber', deactivated: 'slate' } as const;

export function TeamPage() {
  const { state } = useAuth();
  const myId = state.status === 'authenticated' ? state.user._id : null;
  const [page, setPage] = useState(1);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [editing, setEditing] = useState<TeamMember | null>(null);
  const [deactivating, setDeactivating] = useState<TeamMember | null>(null);
  const team = useTeam({ page, limit: 20 });

  return (
    <section className="space-y-6">
      <PageHeader
        title="Team"
        description="Add agents and admins, and manage access."
        actions={
          <Button
            onClick={() => {
              setInviteOpen(true);
            }}
          >
            <UserPlusIcon className="size-4" />
            Add member
          </Button>
        }
      />

      <LeadCapCard />

      {team.isPending ? (
        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <SkeletonBlock label="Loading team" rows={4} />
        </div>
      ) : team.isError ? (
        <div className="rounded-xl border border-gray-200 bg-white">
          <ErrorState error={team.error} onRetry={() => void team.refetch()} />
        </div>
      ) : (
        <>
          <div className="overflow-hidden rounded-xl bg-white border border-gray-200 shadow-panel">
            <table className="w-full text-left text-sm md:[&_td:first-child]:pl-6 md:[&_td:last-child]:pr-6 md:[&_th:first-child]:pl-6 md:[&_th:last-child]:pr-6">
              <thead className="hidden border-b border-gray-100 bg-gray-50/70 text-xs font-medium text-gray-500 md:table-header-group">
                <tr>
                  <th className="px-4 py-3">Member</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Open leads</th>
                  <th className="px-4 py-3">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {team.data.data.map((member) => (
                  <tr key={member.id} className="flex flex-col gap-2 p-4 md:table-row md:p-0">
                    <td className="md:px-4 md:py-3">
                      <div className="flex items-center gap-3">
                        <Avatar name={member.name} size="md" />
                        <div className="min-w-0">
                          <Link
                            to={`/admin/team/${member.id}`}
                            className="font-semibold text-gray-900 hover:text-brand-700 hover:underline"
                          >
                            {member.name}
                          </Link>
                          {member.id === myId && <span className="text-gray-500"> (you)</span>}
                          {member.email && <p className="truncate text-gray-500">{member.email}</p>}
                          {member.phone && (
                            <p className="text-gray-500 tabular-nums">
                              {formatPhone(member.phone)}
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="md:px-4 md:py-3">
                      <Badge tone={member.role === 'admin' ? 'violet' : 'blue'}>
                        {member.role === 'admin' ? 'Admin' : 'Agent'}
                      </Badge>
                    </td>
                    <td className="md:px-4 md:py-3">
                      <div className="flex flex-wrap gap-1.5">
                        <Badge tone={STATUS_TONE[member.status]}>
                          {member.status[0]?.toUpperCase()}
                          {member.status.slice(1)}
                        </Badge>
                        {member.status === 'active' && member.availability === 'away' && (
                          <Badge tone="amber">Away</Badge>
                        )}
                        {member.status === 'active' && member.mustChangePassword && (
                          <Badge tone="slate">Temporary password</Badge>
                        )}
                      </div>
                    </td>
                    <td className="text-gray-700 md:px-4 md:py-3 md:text-right">
                      <span className="md:hidden">Open leads: </span>
                      {member.openLeads}
                      {member.leadCap !== null && (
                        <span className="text-gray-400"> / {member.leadCap}</span>
                      )}
                    </td>
                    <td className="md:px-4 md:py-3">
                      {member.status !== 'deactivated' && (
                        <div className="flex gap-2 md:justify-end">
                          <Button
                            variant="secondary"
                            onClick={() => {
                              setEditing(member);
                            }}
                            aria-label={`Edit ${member.name}`}
                          >
                            <EditIcon className="size-4" />
                            Edit
                          </Button>
                          <Button
                            variant="ghost"
                            className="text-red-700 hover:bg-red-50 hover:text-red-800"
                            onClick={() => {
                              setDeactivating(member);
                            }}
                            aria-label={`Deactivate ${member.name}`}
                          >
                            <UserOffIcon className="size-4" />
                            Deactivate
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            page={team.data.pagination.page}
            totalPages={team.data.pagination.totalPages}
            total={team.data.pagination.total}
            onPage={setPage}
          />
        </>
      )}

      <AddMemberDialog
        open={inviteOpen}
        onClose={() => {
          setInviteOpen(false);
        }}
      />
      {editing && (
        <EditMemberDialog
          member={editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {deactivating && (
        <DeactivateDialog
          member={deactivating}
          onClose={() => {
            setDeactivating(null);
          }}
        />
      )}
    </section>
  );
}

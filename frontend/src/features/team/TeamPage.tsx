import { useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Pagination } from '../../components/ui/Pagination';
import { Spinner } from '../../components/ui/Spinner';
import { toApiError } from '../../lib/api/errors';
import { formatPhone } from '../../lib/format';
import { useAuth } from '../auth/authContext';
import { useTeam } from './api';
import { DeactivateDialog } from './DeactivateDialog';
import { EditMemberDialog } from './EditMemberDialog';
import { InviteDialog } from './InviteDialog';
import { LeadCapCard } from './LeadCapCard';
import type { TeamMember } from './types';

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
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Team</h1>
          <p className="text-sm text-slate-600">Invite agents and admins, and manage access.</p>
        </div>
        <Button
          onClick={() => {
            setInviteOpen(true);
          }}
        >
          Invite member
        </Button>
      </div>

      <LeadCapCard />

      {team.isPending ? (
        <div role="status" className="flex justify-center py-12 text-brand-600">
          <Spinner className="size-6" />
          <span className="sr-only">Loading team</span>
        </div>
      ) : team.isError ? (
        <Alert tone="error">{toApiError(team.error).message}</Alert>
      ) : (
        <>
          <div className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
            <table className="w-full text-left text-sm">
              <thead className="hidden bg-slate-50 text-xs font-medium tracking-wide text-slate-500 uppercase md:table-header-group">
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
              <tbody className="divide-y divide-slate-200">
                {team.data.data.map((member) => (
                  <tr key={member.id} className="flex flex-col gap-2 p-4 md:table-row md:p-0">
                    <td className="md:px-4 md:py-3">
                      <p className="font-medium text-slate-900">
                        {member.name}
                        {member.id === myId && <span className="text-slate-500"> (you)</span>}
                      </p>
                      <p className="text-slate-500">{member.email}</p>
                      {member.phone && (
                        <p className="text-slate-500">{formatPhone(member.phone)}</p>
                      )}
                    </td>
                    <td className="md:px-4 md:py-3">
                      <Badge tone={member.role === 'admin' ? 'violet' : 'blue'}>
                        {member.role === 'admin' ? 'Admin' : 'Agent'}
                      </Badge>
                    </td>
                    <td className="md:px-4 md:py-3">
                      <div className="flex flex-wrap gap-1.5">
                        <Badge tone={STATUS_TONE[member.status]}>{member.status}</Badge>
                        {member.status === 'active' && member.availability === 'away' && (
                          <Badge tone="slate">away</Badge>
                        )}
                      </div>
                    </td>
                    <td className="text-slate-700 md:px-4 md:py-3 md:text-right">
                      <span className="md:hidden">Open leads: </span>
                      {member.openLeads}
                      {member.leadCap !== null && (
                        <span className="text-slate-400"> / {member.leadCap}</span>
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

      <InviteDialog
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

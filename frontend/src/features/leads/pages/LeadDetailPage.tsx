import { type ReactNode, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeftIcon, ChatIcon, PhoneIcon } from '../../../components/icons';
import { Alert } from '../../../components/ui/Alert';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Dialog } from '../../../components/ui/Dialog';
import { SelectField } from '../../../components/ui/SelectField';
import { Spinner } from '../../../components/ui/Spinner';
import { TextAreaField } from '../../../components/ui/TextAreaField';
import { toApiError } from '../../../lib/api/errors';
import {
  formatDate,
  formatDateTime,
  formatMoney,
  formatPhone,
  whatsappUrl,
} from '../../../lib/format';
import { useAuth } from '../../auth/authContext';
import { FollowUpSection } from '../../followUps/FollowUpSection';
import { useActiveAgents } from '../../team/api';
import { useAssignLeads, useChangeStatus, useDeleteLead, useLead, useLogActivity } from '../api';
import { CloseLeadDialog } from '../components/CloseLeadDialog';
import { LeadFormDialog } from '../components/LeadFormDialog';
import { LeadTimeline } from '../components/LeadTimeline';
import { QuickLogDialog } from '../components/QuickLogDialog';
import { StatusBadge } from '../components/StatusBadge';
import { nextStatuses, STATUS_LABEL } from '../rules';
import type { Lead, LeadStatus } from '../types';

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2 text-sm">
      <dt className="text-slate-500">{label}</dt>
      <dd className="min-w-0 text-right break-words text-slate-900">{children}</dd>
    </div>
  );
}

function NoteForm({ leadId }: { leadId: string }) {
  const log = useLogActivity();
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (note.trim() === '') return;
    setError(null);
    try {
      await log.mutateAsync({ id: leadId, type: 'note', note: note.trim() });
      setNote('');
    } catch (err) {
      const apiError = toApiError(err);
      setError(apiError.fields?.note?.[0] ?? apiError.message);
    }
  };
  return (
    <div className="space-y-2">
      <TextAreaField
        label="Add a note"
        maxLength={2000}
        value={note}
        error={error ?? undefined}
        onChange={(e) => {
          setNote(e.target.value);
        }}
      />
      <div className="flex justify-end">
        <Button
          variant="secondary"
          disabled={note.trim() === ''}
          loading={log.isPending}
          onClick={() => void save()}
        >
          Add note
        </Button>
      </div>
    </div>
  );
}

function StatusActions({ lead, isAdmin }: { lead: Lead; isAdmin: boolean }) {
  const change = useChangeStatus();
  const [closing, setClosing] = useState<'won' | 'lost' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const options = nextStatuses(lead.status, isAdmin ? 'admin' : 'agent');

  const move = async (status: LeadStatus) => {
    if (status === 'won' || status === 'lost') {
      setClosing(status);
      return;
    }
    setError(null);
    try {
      await change.mutateAsync({ id: lead.id, status });
    } catch (err) {
      setError(toApiError(err).message);
    }
  };

  if (options.length === 0) return null;
  const reopen = lead.status === 'won' || lead.status === 'lost';
  return (
    <div className="space-y-2">
      {error && <Alert tone="error">{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        {options.map((status) => (
          <Button
            key={status}
            variant={status === 'won' ? 'primary' : status === 'lost' ? 'danger' : 'secondary'}
            loading={change.isPending && change.variables.status === status}
            onClick={() => void move(status)}
          >
            {reopen ? 'Reopen' : `Mark ${STATUS_LABEL[status].toLowerCase()}`}
          </Button>
        ))}
      </div>
      <CloseLeadDialog
        leadId={lead.id}
        outcome={closing}
        onClose={() => {
          setClosing(null);
        }}
      />
    </div>
  );
}

function AdminTools({ lead, listPath }: { lead: Lead; listPath: string }) {
  const agents = useActiveAgents();
  const assign = useAssignLeads();
  const remove = useDeleteLead();
  const navigate = useNavigate();
  const [agentId, setAgentId] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <h2 className="text-sm font-semibold text-slate-900">Assignment</h2>
      {error && <Alert tone="error">{error}</Alert>}
      <div className="flex gap-2">
        <SelectField
          label="Assign to"
          hideLabel
          className="flex-1"
          value={agentId}
          onChange={(e) => {
            setAgentId(e.target.value);
          }}
        >
          <option value="">
            {lead.assignee ? `Assigned to ${lead.assignee.name}` : 'Unassigned'}
          </option>
          {(agents.data ?? [])
            .filter((a) => a.id !== lead.assignedTo)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
        </SelectField>
        <Button
          variant="secondary"
          disabled={agentId === ''}
          loading={assign.isPending}
          onClick={() => {
            setError(null);
            assign.mutate(
              { leadIds: [lead.id], agentId },
              {
                onSuccess: () => {
                  setAgentId('');
                },
                onError: (err) => {
                  setError(toApiError(err).message);
                },
              },
            );
          }}
        >
          {lead.assignedTo ? 'Reassign' : 'Assign'}
        </Button>
      </div>
      <Button
        variant="ghost"
        className="text-red-700 hover:bg-red-50 hover:text-red-800"
        onClick={() => {
          setConfirmDelete(true);
        }}
      >
        Delete lead
      </Button>
      <Dialog
        open={confirmDelete}
        title="Delete this lead?"
        description="It disappears from every list. Its history is kept."
        onClose={() => {
          setConfirmDelete(false);
        }}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setConfirmDelete(false);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={remove.isPending}
              onClick={() => {
                remove.mutate(lead.id, {
                  onSuccess: () => {
                    void navigate(listPath, { replace: true });
                  },
                  onError: (err) => {
                    setConfirmDelete(false);
                    setError(toApiError(err).message);
                  },
                });
              }}
            >
              Delete
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-700">{lead.name}</p>
      </Dialog>
    </section>
  );
}

/** Lead detail (WORK-2), shared by /admin/leads/:id and /agent/leads/:id. */
export function LeadDetailPage({
  listPath,
  detailBasePath,
}: {
  listPath: string;
  detailBasePath: string;
}) {
  const { id = '' } = useParams();
  const { state } = useAuth();
  const isAdmin = state.status === 'authenticated' && state.user.role === 'admin';
  const currency = state.status === 'authenticated' ? state.user.tenant.currency : 'INR';
  const lead = useLead(id);
  const [logging, setLogging] = useState<'call' | 'whatsapp' | null>(null);
  const [editing, setEditing] = useState(false);

  const back = (
    <Link
      to={listPath}
      className="inline-flex items-center gap-1 text-sm font-medium text-slate-600 hover:text-slate-900"
    >
      <ArrowLeftIcon className="size-4" />
      Back to leads
    </Link>
  );

  if (lead.isPending) {
    return (
      <div role="status" className="flex justify-center py-16 text-brand-600">
        <Spinner className="size-6" />
        <span className="sr-only">Loading lead</span>
      </div>
    );
  }
  if (lead.isError) {
    const notFound = toApiError(lead.error).status === 404;
    return (
      <div className="space-y-4">
        {back}
        <Alert tone="error">
          {notFound ? "This lead doesn't exist or isn't yours." : toApiError(lead.error).message}
        </Alert>
      </div>
    );
  }

  const l = lead.data;
  const phone = l.phoneE164;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {back}
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold text-slate-900">{l.name}</h1>
          <StatusBadge status={l.status} />
          {l.flags.needsAssignment && <Badge tone="amber">Needs assignment</Badge>}
          {l.doNotCall && <Badge tone="red">Do not call</Badge>}
        </div>
        {l.status === 'won' && (
          <p className="text-sm text-emerald-700">Won · {formatMoney(l.wonValue, currency)}</p>
        )}
        {l.status === 'lost' && <p className="text-sm text-slate-600">Lost · {l.lostReason}</p>}
      </header>

      {/* WORK-3 / WORK-8: one-tap contact, hidden when the lead is Do not call */}
      {phone && !l.doNotCall && (
        <div className="grid grid-cols-2 gap-2">
          <a
            href={`tel:${phone}`}
            onClick={() => {
              setLogging('call');
            }}
            className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-600 text-sm font-semibold text-white hover:bg-brand-700"
          >
            <PhoneIcon />
            Call
          </a>
          <a
            href={whatsappUrl(phone)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => {
              setLogging('whatsapp');
            }}
            className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700"
          >
            <ChatIcon />
            WhatsApp
          </a>
        </div>
      )}

      <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Details</h2>
          <Button
            variant="ghost"
            onClick={() => {
              setEditing(true);
            }}
          >
            Edit
          </Button>
        </div>
        <dl className="divide-y divide-slate-100">
          {phone && <Detail label="Phone">{formatPhone(phone)}</Detail>}
          {l.email && <Detail label="Email">{l.email}</Detail>}
          {l.city && <Detail label="City">{l.city}</Detail>}
          {l.source && <Detail label="Source">{l.source}</Detail>}
          <Detail label="Assigned to">{l.assignee?.name ?? 'Unassigned'}</Detail>
          {l.assignedAt && <Detail label="Assigned">{formatDate(l.assignedAt)}</Detail>}
          {l.nextFollowUpAt && (
            <Detail label="Next follow-up">{formatDateTime(l.nextFollowUpAt)}</Detail>
          )}
          {l.firstContactAt && (
            <Detail label="First contact">{formatDateTime(l.firstContactAt)}</Detail>
          )}
          <Detail label="Created">{formatDate(l.createdAt)}</Detail>
          {Object.entries(l.extra).map(([key, value]) => (
            <Detail key={key} label={key}>
              {value}
            </Detail>
          ))}
        </dl>
      </section>

      <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
        <h2 className="text-sm font-semibold text-slate-900">Status</h2>
        <StatusActions lead={l} isAdmin={isAdmin} />
        {nextStatuses(l.status, isAdmin ? 'admin' : 'agent').length === 0 && (
          <p className="text-sm text-slate-600">Closed. An admin can reopen it.</p>
        )}
      </section>

      <FollowUpSection leadId={l.id} isOpenLead={l.status !== 'won' && l.status !== 'lost'} />

      {isAdmin && <AdminTools lead={l} listPath={listPath} />}

      <section className="space-y-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
        <h2 className="text-sm font-semibold text-slate-900">Activity</h2>
        <NoteForm leadId={l.id} />
        <LeadTimeline leadId={l.id} currency={currency} />
      </section>

      <QuickLogDialog
        leadId={l.id}
        channel={logging}
        onClose={() => {
          setLogging(null);
        }}
      />
      {editing && (
        <LeadFormDialog
          lead={l}
          open
          detailBasePath={detailBasePath}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </div>
  );
}

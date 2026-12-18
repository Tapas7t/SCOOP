// The lead's full detail (WORK-2): shared by the agent's lead page and the admin's lead drawer.
import { useDealValue } from '../../auth/useDealValue';
import { type ReactNode, useState } from 'react';
import {
  ChatIcon,
  EditIcon,
  LostIcon,
  NoteIcon,
  PhoneIcon,
  ReassignIcon,
  TrashIcon,
  UndoIcon,
  WonIcon,
} from '../../../components/icons';
import { Alert } from '../../../components/ui/Alert';
import { Avatar } from '../../../components/ui/Avatar';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { ConfirmDialog } from '../../../components/ui/Dialog';
import { Panel } from '../../../components/ui/Panel';
import { SelectField } from '../../../components/ui/SelectField';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { TextAreaField } from '../../../components/ui/TextAreaField';
import { toApiError } from '../../../lib/api/errors';
import {
  formatDate,
  formatDateTime,
  formatMoney,
  formatPhone,
  whatsappUrl,
} from '../../../lib/format';
import { FollowUpSection } from '../../followUps/FollowUpSection';
import { useActiveAgents } from '../../team/api';
import { useAssignLeads, useChangeStatus, useDeleteLead, useLogActivity } from '../api';
import { isRecentNote, nextStatuses, STATUS_LABEL } from '../rules';
import type { Lead, LeadStatus } from '../types';
import { CloseLeadDialog } from './CloseLeadDialog';
import { LeadFormDialog } from './LeadFormDialog';
import { LeadTimeline } from './LeadTimeline';
import { LeadFlags } from './LeadFlags';
import { QuickLogDialog } from './QuickLogDialog';

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2.5 text-sm">
      <dt className="text-gray-500">{label}</dt>
      <dd className="min-w-0 text-right font-medium break-words text-gray-900">{children}</dd>
    </div>
  );
}

/** Name, status and flags. */
export function LeadTitle({
  lead,
  currency,
  as: Tag = 'h1',
}: {
  lead: Lead;
  currency: string;
  as?: 'h1' | 'h2';
}) {
  const dealValue = useDealValue();
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <Tag className="text-xl font-bold tracking-tight break-words text-gray-900">
          {lead.name}
        </Tag>
        <StatusBadge status={lead.status} />
        {lead.flags.needsAssignment && <Badge tone="amber">Needs assignment</Badge>}
        <LeadFlags flags={lead.flags} />
        {lead.doNotCall && <Badge tone="red">Do not call</Badge>}
      </div>
      {lead.status === 'won' && (
        <p className="text-sm font-medium text-status-won-text">
          {dealValue.enabled && lead.wonValue !== null
            ? `Won · ${dealValue.label} ${formatMoney(lead.wonValue, currency)}`
            : 'Won'}
        </p>
      )}
      {lead.status === 'lost' && <p className="text-sm text-gray-600">Lost · {lead.lostReason}</p>}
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
          size="sm"
          disabled={note.trim() === ''}
          loading={log.isPending}
          onClick={() => void save()}
        >
          <NoteIcon className="size-4" />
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

  if (options.length === 0) {
    return <p className="text-sm text-gray-600">Closed. An admin can reopen it.</p>;
  }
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
            {reopen ? (
              <UndoIcon className="size-4" />
            ) : status === 'won' ? (
              <WonIcon className="size-4" />
            ) : status === 'lost' ? (
              <LostIcon className="size-4" />
            ) : null}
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

function Assignment({ lead }: { lead: Lead }) {
  const agents = useActiveAgents();
  const assign = useAssignLeads();
  const [agentId, setAgentId] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        {lead.assignee ? (
          <>
            <Avatar name={lead.assignee.name} size="md" />
            <div className="text-sm">
              <p className="font-semibold text-gray-900">{lead.assignee.name}</p>
              {lead.assignedAt && (
                <p className="text-gray-500">Since {formatDate(lead.assignedAt)}</p>
              )}
            </div>
          </>
        ) : (
          <p className="text-sm text-gray-600">Nobody has this lead yet.</p>
        )}
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      <div className="flex gap-2">
        <SelectField
          label={lead.assignedTo ? 'Reassign to' : 'Assign to'}
          hideLabel
          className="flex-1"
          value={agentId}
          onChange={(e) => {
            setAgentId(e.target.value);
          }}
        >
          <option value="">{lead.assignedTo ? 'Reassign to…' : 'Assign to…'}</option>
          {(agents.data ?? [])
            .filter((a) => a.id !== lead.assignedTo)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.openLeads} open)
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
          <ReassignIcon className="size-4" />
          {lead.assignedTo ? 'Reassign' : 'Assign'}
        </Button>
      </div>
    </div>
  );
}

function DeleteLead({ lead, onDeleted }: { lead: Lead; onDeleted: () => void }) {
  const remove = useDeleteLead();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-2">
      {error && <Alert tone="error">{error}</Alert>}
      <Button
        variant="ghost"
        className="text-status-lost-text hover:bg-status-lost-soft hover:text-status-lost-text"
        onClick={() => {
          setOpen(true);
        }}
      >
        <TrashIcon className="size-4" />
        Delete lead
      </Button>
      <ConfirmDialog
        open={open}
        title="Delete this lead?"
        description={`${lead.name} disappears from every list. Its history is kept.`}
        confirmLabel="Delete"
        tone="danger"
        loading={remove.isPending}
        onClose={() => {
          setOpen(false);
        }}
        onConfirm={() => {
          remove.mutate(lead.id, {
            onSuccess: onDeleted,
            onError: (err) => {
              setOpen(false);
              setError(toApiError(err).message);
            },
          });
        }}
      />
    </div>
  );
}

/** Everything below the title: contact buttons, details, status, follow-up, activity. */
export function LeadDetail({
  lead: l,
  isAdmin,
  currency,
  leadHref,
  onDeleted,
}: {
  lead: Lead;
  isAdmin: boolean;
  currency: string;
  leadHref: (id: string) => string;
  onDeleted: () => void;
}) {
  const [logging, setLogging] = useState<'call' | 'whatsapp' | null>(null);
  const [editing, setEditing] = useState(false);
  const phone = l.phoneE164;

  return (
    <div className="space-y-6">
      {/* WORK-3 / WORK-8: one-tap contact, hidden when the lead is Do not call */}
      {phone && !l.doNotCall && (
        <div className="grid grid-cols-2 gap-3">
          <a
            href={`tel:${phone}`}
            onClick={() => {
              setLogging('call');
            }}
            className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-600 text-base font-semibold text-white hover:bg-brand-700 active:bg-brand-800"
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
            className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-status-won-text text-base font-semibold text-white hover:opacity-90"
          >
            <ChatIcon />
            WhatsApp
          </a>
        </div>
      )}

      <Panel
        title="Contact"
        actions={
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setEditing(true);
            }}
          >
            <EditIcon className="size-4" />
            Edit
          </Button>
        }
        bodyClassName="px-6 pb-3"
      >
        <dl className="divide-y divide-gray-100">
          {phone && <Detail label="Phone">{formatPhone(phone)}</Detail>}
          {l.email && <Detail label="Email">{l.email}</Detail>}
          {l.city && <Detail label="City">{l.city}</Detail>}
          {l.source && <Detail label="Source">{l.source}</Detail>}
          {!isAdmin && <Detail label="Assigned to">{l.assignee?.name ?? 'Unassigned'}</Detail>}
          {l.nextFollowUpAt && (
            <Detail label="Next follow-up">{formatDateTime(l.nextFollowUpAt)}</Detail>
          )}
          {l.firstContactAt && (
            <Detail label="First contact">{formatDateTime(l.firstContactAt)}</Detail>
          )}
          {l.closedAt && <Detail label="Closed">{formatDateTime(l.closedAt)}</Detail>}
          <Detail label="Created">{formatDate(l.createdAt)}</Detail>
          {Object.entries(l.extra).map(([key, value]) => (
            <Detail key={key} label={key}>
              {value}
            </Detail>
          ))}
        </dl>
      </Panel>

      {isAdmin && l.lastNote && <LatestNote note={l.lastNote} />}

      <Panel title="Status">
        <StatusActions lead={l} isAdmin={isAdmin} />
      </Panel>

      {isAdmin && (
        <Panel title="Assigned agent">
          <Assignment lead={l} />
        </Panel>
      )}

      <FollowUpSection leadId={l.id} isOpenLead={l.status !== 'won' && l.status !== 'lost'} />

      <Panel title="Notes and activity">
        <div className="space-y-5">
          <NoteForm leadId={l.id} />
          <LeadTimeline leadId={l.id} currency={currency} />
        </div>
      </Panel>

      {isAdmin && <DeleteLead lead={l} onDeleted={onDeleted} />}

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
          leadHref={leadHref}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </div>
  );
}

/** Admins: the newest note, pinned so they see what the agent wrote without scrolling the history. */
function LatestNote({ note }: { note: NonNullable<Lead['lastNote']> }) {
  const recent = isRecentNote(note.at);
  return (
    <Panel
      title="Latest note"
      description={`${note.by?.name ?? 'Someone'}, ${formatDateTime(note.at)}`}
      actions={recent ? <Badge tone="amber">New</Badge> : undefined}
    >
      <p className="flex gap-2 text-sm text-gray-800">
        <NoteIcon className="mt-0.5 size-4 shrink-0 text-gray-400" />
        <span className="min-w-0 break-words">{note.text}</span>
      </p>
      {note.text.endsWith('…') && (
        <p className="mt-2 text-xs text-gray-500">The full note is in Notes and activity below.</p>
      )}
    </Panel>
  );
}

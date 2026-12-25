import { type ReactNode, useState } from 'react';
import { EditIcon, TrashIcon } from '../../../components/icons';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { ConfirmDialog } from '../../../components/ui/Dialog';
import { Spinner } from '../../../components/ui/Spinner';
import { TextAreaField } from '../../../components/ui/TextAreaField';
import { toApiError } from '../../../lib/api/errors';
import { formatDateTime, formatRelative } from '../../../lib/format';
import { useAuth } from '../../auth/authContext';
import { useActivities, useDeleteNote, useEditNote } from '../api';
import { describeActivity } from '../describeActivity';
import { canDeleteNote, canEditNote, NOTE_EDIT_MINUTES } from '../rules';
import type { Activity } from '../types';

export function LeadTimeline({ leadId, currency }: { leadId: string; currency: string }) {
  const activities = useActivities(leadId);

  if (activities.isPending) {
    return (
      <div role="status" className="flex justify-center py-6 text-brand-600">
        <Spinner />
        <span className="sr-only">Loading timeline</span>
      </div>
    );
  }
  if (activities.isError) return <Alert tone="error">{toApiError(activities.error).message}</Alert>;

  const items = activities.data.pages.flatMap((page) => page.data);
  return (
    <div className="space-y-3">
      <ol className="space-y-4">
        {items.map((a) => (
          <li key={a.id} className="relative border-l-2 border-gray-200 pl-4">
            <span
              aria-hidden="true"
              className={`absolute top-1.5 -left-[5px] size-2 rounded-full ${
                a.type === 'call' || a.type === 'whatsapp' ? 'bg-brand-500' : 'bg-gray-300'
              }`}
            />
            <p className="text-sm text-gray-900">{describeActivity(a, currency)}</p>
            <EntryNote leadId={leadId} activity={a} />
          </li>
        ))}
      </ol>
      {activities.hasNextPage && (
        <Button
          variant="secondary"
          fullWidth
          loading={activities.isFetchingNextPage}
          onClick={() => void activities.fetchNextPage()}
        >
          Show older
        </Button>
      )}
    </div>
  );
}

/**
 * The note on a timeline entry, with Edit / Delete where allowed (WORK-7a): the author in the
 * first 15 minutes, and admins can delete any note. Edited notes say so; deleted ones say who.
 */
function EntryNote({ leadId, activity: a }: { leadId: string; activity: Activity }) {
  const { state } = useAuth();
  // The API calls the signed-in user's id `_id`; the rules compare it with activity.actor.id.
  const user = state.user ? { id: state.user._id, role: state.user.role } : null;
  const edit = useEditNote();
  const remove = useDeleteNote();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const note = typeof a.payload.note === 'string' ? a.payload.note : '';
  const edited = typeof a.payload.noteEditedAt === 'string';
  const deletedAt = typeof a.payload.noteDeletedAt === 'string' ? a.payload.noteDeletedAt : null;
  const mayEdit = note !== '' && user !== null && canEditNote(a, user);
  const mayDelete = note !== '' && user !== null && canDeleteNote(a, user);
  const ownNote = user !== null && a.actor?.id === user.id;

  const save = async () => {
    setError(null);
    try {
      await edit.mutateAsync({ leadId, activityId: a.id, note: draft.trim() });
      setEditing(false);
    } catch (err) {
      const apiError = toApiError(err);
      setError(apiError.fields?.note?.[0] ?? apiError.message);
    }
  };
  const confirmDelete = async () => {
    setError(null);
    try {
      await remove.mutateAsync({ leadId, activityId: a.id });
      setConfirming(false);
    } catch (err) {
      setConfirming(false);
      setError(toApiError(err).message);
    }
  };

  const time = (
    <time
      dateTime={a.createdAt}
      title={formatDateTime(a.createdAt)}
      className="text-xs text-gray-500"
    >
      {formatRelative(a.createdAt)}
    </time>
  );

  return (
    <>
      {deletedAt && (
        <p className="mt-1 text-sm text-gray-500 italic">
          Note deleted by {a.noteDeletedBy?.name ?? 'someone'}, {formatRelative(deletedAt)}
        </p>
      )}

      {note !== '' && !editing && (
        <p className="mt-1 rounded-lg bg-gray-50 px-3 py-2 text-sm whitespace-pre-wrap text-gray-700">
          {note}
          {edited && <span className="ml-1.5 text-xs text-gray-500">(edited)</span>}
        </p>
      )}

      {editing && (
        <div className="mt-2 space-y-2">
          <TextAreaField
            label="Edit note"
            maxLength={2000}
            value={draft}
            autoFocus
            error={error ?? undefined}
            hint={`You can change your note for ${String(NOTE_EDIT_MINUTES)} minutes after writing it.`}
            onChange={(e) => {
              setDraft(e.target.value);
            }}
          />
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setEditing(false);
                setError(null);
              }}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={draft.trim() === '' || draft.trim() === note}
              loading={edit.isPending}
              onClick={() => void save()}
            >
              Save note
            </Button>
          </div>
        </div>
      )}

      <div className="mt-0.5 flex flex-wrap items-center gap-x-1">
        {time}
        {!editing && (mayEdit || mayDelete) && (
          <>
            <span aria-hidden="true" className="px-1 text-xs text-gray-300">
              |
            </span>
            {mayEdit && (
              <NoteAction
                label="Edit"
                srLabel="Edit this note"
                icon={<EditIcon className="size-3.5" />}
                onClick={() => {
                  setDraft(note);
                  setError(null);
                  setEditing(true);
                }}
              />
            )}
            {mayDelete && (
              <NoteAction
                label="Delete"
                srLabel="Delete this note"
                danger
                icon={<TrashIcon className="size-3.5" />}
                onClick={() => {
                  setError(null);
                  setConfirming(true);
                }}
              />
            )}
          </>
        )}
      </div>
      {error && !editing && (
        <p role="alert" className="mt-1 text-xs text-status-lost-text">
          {error}
        </p>
      )}

      <ConfirmDialog
        open={confirming}
        title="Delete this note?"
        description={
          ownNote
            ? 'The note is removed for good. The history will show that you deleted it.'
            : `The note by ${a.actor?.name ?? 'this user'} is removed for good. The history will show that you deleted it.`
        }
        confirmLabel="Delete note"
        tone="danger"
        loading={remove.isPending}
        onConfirm={() => void confirmDelete()}
        onClose={() => {
          setConfirming(false);
        }}
      />
    </>
  );
}

function NoteAction({
  label,
  srLabel,
  icon,
  danger = false,
  onClick,
}: {
  label: string;
  srLabel: string;
  icon: ReactNode;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={srLabel}
      onClick={onClick}
      className={`inline-flex min-h-8 max-md:min-h-11 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-600 ${
        danger
          ? 'text-gray-500 hover:bg-red-50 hover:text-status-lost-text'
          : 'text-gray-500 hover:bg-gray-100 hover:text-gray-900'
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

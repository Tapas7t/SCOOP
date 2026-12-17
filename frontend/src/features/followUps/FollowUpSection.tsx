import { useState } from 'react';
import { ClockIcon } from '../../components/icons';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { TextAreaField } from '../../components/ui/TextAreaField';
import { TextField } from '../../components/ui/TextField';
import { toApiError } from '../../lib/api/errors';
import { formatDateTime, formatRelative } from '../../lib/format';
import { type FollowUp, useCloseFollowUp, useFollowUps, useScheduleFollowUp } from './api';
import { localInputToIso, quickPicks, toLocalInput } from './time';

function ScheduleDialog({
  leadId,
  current,
  open,
  onClose,
}: {
  leadId: string;
  current: FollowUp | null;
  open: boolean;
  onClose: () => void;
}) {
  const schedule = useScheduleFollowUp();
  const [when, setWhen] = useState(() =>
    toLocalInput(current ? new Date(current.dueAt) : (quickPicks()[1]?.value ?? new Date())),
  );
  const [note, setNote] = useState(current?.note ?? '');
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const dueAt = localInputToIso(when);
    if (!dueAt || new Date(dueAt).getTime() < Date.now() - 60_000) {
      setError('Pick a date and time in the future.');
      return;
    }
    setError(null);
    try {
      await schedule.mutateAsync({ leadId, dueAt, ...(note.trim() ? { note: note.trim() } : {}) });
      onClose();
    } catch (err) {
      const apiError = toApiError(err);
      setError(apiError.fields?.dueAt?.[0] ?? apiError.message);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={current ? 'Reschedule follow-up' : 'Schedule a follow-up'}
      description="You'll get a notification when it's due."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={schedule.isPending} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="flex flex-wrap gap-2">
          {quickPicks().map((pick) => (
            <button
              key={pick.label}
              type="button"
              onClick={() => {
                setWhen(toLocalInput(pick.value));
              }}
              className="rounded-full px-3 py-1.5 text-sm font-medium text-gray-700 ring-1 ring-gray-300 hover:bg-gray-50"
            >
              {pick.label}
            </button>
          ))}
        </div>
        <TextField
          label="Date and time"
          type="datetime-local"
          value={when}
          min={toLocalInput(new Date())}
          onChange={(e) => {
            setWhen(e.target.value);
          }}
        />
        <TextAreaField
          label="Note (optional)"
          maxLength={2000}
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
          }}
        />
      </div>
    </Dialog>
  );
}

/** Lead detail: the pending follow-up with Done / Reschedule / Cancel, or a Schedule button. */
export function FollowUpSection({ leadId, isOpenLead }: { leadId: string; isOpenLead: boolean }) {
  const followUps = useFollowUps({ when: 'all', leadId, limit: 1 });
  const close = useCloseFollowUp();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = followUps.data?.data[0] ?? null;

  if (!isOpenLead && !current) return null;

  const finish = async (action: 'done' | 'cancel') => {
    if (!current) return;
    setError(null);
    try {
      await close.mutateAsync({ id: current.id, action });
    } catch (err) {
      setError(toApiError(err).message);
    }
  };

  return (
    <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 shadow-panel md:p-5">
      <h2 className="text-base font-semibold text-gray-900">Follow-up</h2>
      {error && <Alert tone="error">{error}</Alert>}
      {current ? (
        <div
          className={`flex items-start gap-3 rounded-xl p-3 ${current.overdue ? 'bg-red-50 ring-1 ring-red-200' : 'bg-gray-50'}`}
        >
          <ClockIcon
            className={`mt-0.5 size-5 shrink-0 ${current.overdue ? 'text-red-600' : 'text-gray-500'}`}
          />
          <div className="min-w-0 flex-1">
            <p
              className={`text-sm font-medium ${current.overdue ? 'text-red-800' : 'text-gray-900'}`}
            >
              {current.overdue ? 'Overdue · ' : ''}
              {formatDateTime(current.dueAt)}
              <span className="font-normal text-gray-500"> ({formatRelative(current.dueAt)})</span>
            </p>
            {current.note && (
              <p className="mt-1 text-sm whitespace-pre-wrap text-gray-700">{current.note}</p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                loading={close.isPending && close.variables.action === 'done'}
                onClick={() => void finish('done')}
              >
                Mark done
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setEditing(true);
                }}
              >
                Reschedule
              </Button>
              <Button variant="ghost" onClick={() => void finish('cancel')}>
                Cancel follow-up
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <Button
          variant="secondary"
          onClick={() => {
            setEditing(true);
          }}
        >
          <ClockIcon className="size-4" />
          Schedule follow-up
        </Button>
      )}
      {editing && (
        <ScheduleDialog
          leadId={leadId}
          current={current}
          open
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </section>
  );
}

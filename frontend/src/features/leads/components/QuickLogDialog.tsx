import { useState } from 'react';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { Dialog } from '../../../components/ui/Dialog';
import { TextAreaField } from '../../../components/ui/TextAreaField';
import { toApiError } from '../../../lib/api/errors';
import { useLogActivity } from '../api';
import { OUTCOMES } from '../rules';
import type { ContactOutcome } from '../types';

/** WORK-4: after tapping Call / WhatsApp, log the outcome in one tap plus an optional note. */
export function QuickLogDialog({
  leadId,
  channel,
  onClose,
}: {
  leadId: string;
  channel: 'call' | 'whatsapp' | null;
  onClose: () => void;
}) {
  const log = useLogActivity();
  const [outcome, setOutcome] = useState<ContactOutcome | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setOutcome(null);
    setNote('');
    setError(null);
    onClose();
  };

  const save = async () => {
    if (channel === null) return;
    if (outcome === null) {
      setError('Choose what happened.');
      return;
    }
    setError(null);
    try {
      await log.mutateAsync({
        id: leadId,
        type: channel,
        outcome,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      close();
    } catch (err) {
      const apiError = toApiError(err);
      setError(apiError.fields?.note?.[0] ?? apiError.message);
    }
  };

  return (
    <Dialog
      open={channel !== null}
      onClose={close}
      title={channel === 'whatsapp' ? 'How did the WhatsApp go?' : 'How did the call go?'}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Skip
          </Button>
          <Button loading={log.isPending} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        <div role="radiogroup" aria-label="Outcome" className="grid grid-cols-2 gap-2">
          {OUTCOMES.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={outcome === option.value}
              onClick={() => {
                setOutcome(option.value);
              }}
              className={`min-h-12 rounded-lg px-3 text-sm font-medium ring-1 ring-inset ${
                outcome === option.value
                  ? 'bg-brand-600 text-white ring-brand-600'
                  : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-50'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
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

// SET-6: the amount recorded when a lead is won. Rename it (Course fee, Premium, Loan amount)
// or turn it off: then Won asks for no amount and the dashboard, reports and exports hide it.
import { useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Panel } from '../../components/ui/Panel';
import { Switch } from '../../components/ui/Switch';
import { TextField } from '../../components/ui/TextField';
import { toApiError } from '../../lib/api/errors';
import { useAuth } from '../auth/authContext';
import { type BusinessSettings, useUpdateSettings } from './api';

const SUGGESTIONS = ['Deal value', 'Course fee', 'Premium', 'Loan amount'];

export function DealValuePanel({ settings }: { settings: BusinessSettings }) {
  const initial = settings.dealValue ?? { enabled: true, label: 'Deal value' };
  const update = useUpdateSettings();
  const { reloadUser } = useAuth();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [label, setLabel] = useState(initial.label);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const trimmed = label.trim();
  const changed = enabled !== initial.enabled || trimmed !== initial.label;

  const save = async () => {
    setMessage(null);
    if (trimmed === '') {
      setError('Enter a name, e.g. Deal value');
      return;
    }
    setError(null);
    try {
      await update.mutateAsync({ dealValue: { enabled, label: trimmed } });
      await reloadUser();
      setMessage({ tone: 'success', text: 'Saved.' });
    } catch (err) {
      const apiError = toApiError(err);
      const fieldError =
        apiError.fields?.['dealValue.label']?.[0] ?? apiError.fields?.dealValue?.[0];
      if (fieldError) setError(fieldError);
      else setMessage({ tone: 'error', text: apiError.message });
    }
  };

  return (
    <Panel
      title="Deal value"
      description="The amount recorded when a lead is won, and what your team calls it."
    >
      <form
        noValidate
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
        <div className="flex items-start justify-between gap-4">
          <div>
            <p id="deal-value-switch" className="text-sm font-semibold text-gray-900">
              Ask for an amount when a lead is won
            </p>
            <p className="text-sm text-gray-600">
              Off: Won needs no amount, and amounts are hidden on the dashboard, reports and
              exports.
            </p>
          </div>
          <Switch checked={enabled} onChange={setEnabled} labelledBy="deal-value-switch" />
        </div>
        {enabled && (
          <div className="max-w-sm space-y-2">
            <TextField
              label="Name for the amount"
              maxLength={40}
              value={label}
              error={error ?? undefined}
              onChange={(e) => {
                setLabel(e.target.value);
              }}
            />
            <div className="flex flex-wrap gap-1.5" aria-label="Common names">
              {SUGGESTIONS.filter((s) => s !== trimmed).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setLabel(s);
                  }}
                  className="min-h-8 rounded-full border border-gray-200 px-3 text-xs font-medium text-gray-700 hover:border-gray-300 hover:bg-gray-50"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="flex justify-end border-t border-gray-100 pt-4">
          <Button type="submit" loading={update.isPending} disabled={!changed}>
            Save
          </Button>
        </div>
      </form>
    </Panel>
  );
}

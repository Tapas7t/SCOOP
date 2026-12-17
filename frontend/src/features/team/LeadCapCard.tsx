import { useState } from 'react';
import { Button } from '../../components/ui/Button';
import { TextField } from '../../components/ui/TextField';
import { toApiError } from '../../lib/api/errors';
import { useSettings, useUpdateSettings } from '../settings/api';

/** Business default open-lead cap (PRD DIST-2, SET-3). Agents' own caps override it. */
export function LeadCapCard() {
  const settings = useSettings();
  if (!settings.data) return null;
  return (
    <LeadCapForm key={String(settings.data.openLeadCap)} initial={settings.data.openLeadCap} />
  );
}

function LeadCapForm({ initial }: { initial: number | null }) {
  const update = useUpdateSettings();
  const [value, setValue] = useState(initial === null ? '' : String(initial));
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const trimmed = value.trim();
  const valid = trimmed === '' || (/^\d+$/.test(trimmed) && Number(trimmed) <= 10_000);
  const changed = trimmed !== (initial === null ? '' : String(initial));

  const save = async () => {
    setMessage(null);
    try {
      await update.mutateAsync({ openLeadCap: trimmed === '' ? null : Number(trimmed) });
      setMessage({ error: false, text: 'Saved.' });
    } catch (err) {
      setMessage({ error: true, text: toApiError(err).message });
    }
  };

  return (
    <section className="rounded-xl bg-white p-4 border border-gray-200 shadow-panel">
      <div className="flex flex-wrap items-end gap-3">
        <TextField
          label="Default open-lead cap per agent"
          inputMode="numeric"
          placeholder="No cap"
          value={value}
          error={valid ? undefined : 'A whole number up to 10,000, or empty for no cap'}
          hint="Round-robin skips agents at their cap. An agent's own cap (Edit) overrides this."
          onChange={(e) => {
            setValue(e.target.value);
          }}
          className="w-full max-w-sm"
        />
        <Button
          variant="secondary"
          disabled={!valid || !changed}
          loading={update.isPending}
          onClick={() => void save()}
        >
          Save
        </Button>
        {message && (
          <p
            role="status"
            className={`text-sm ${message.error ? 'text-red-600' : 'text-emerald-700'}`}
          >
            {message.text}
          </p>
        )}
      </div>
    </section>
  );
}

import { useState } from 'react';
import { CloseIcon, PlusIcon } from '../../components/icons';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Panel } from '../../components/ui/Panel';
import { toApiError } from '../../lib/api/errors';
import { useAuth } from '../auth/authContext';
import { type BusinessSettings, useUpdateSettings } from './api';

interface ListConfig {
  field: 'leadSources' | 'lostReasons';
  title: string;
  description: string;
  addLabel: string;
  max: number;
  min: number;
}

const LISTS: ListConfig[] = [
  {
    field: 'leadSources',
    title: 'Lead sources',
    description:
      'Where leads come from, offered as choices when adding a lead or filtering. Imported leads keep the source in their file, listed here or not.',
    addLabel: 'Add a source',
    max: 50,
    min: 0,
  },
  {
    field: 'lostReasons',
    title: 'Lost reasons',
    description: 'Agents pick one when they mark a lead Lost. Used by the Lost reasons report.',
    addLabel: 'Add a reason',
    max: 30,
    min: 1,
  },
];

/** One editable list: chips with remove buttons, an add field, and Save. */
function ListEditor({ config, saved }: { config: ListConfig; saved: string[] }) {
  const update = useUpdateSettings();
  const { reloadUser } = useAuth();
  const [items, setItems] = useState(saved);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const changed = JSON.stringify(items) !== JSON.stringify(saved);

  const add = () => {
    const value = draft.trim();
    if (!value) return;
    if (value.length > 60) {
      setError('Keep it under 60 characters.');
      return;
    }
    if (items.some((i) => i.toLowerCase() === value.toLowerCase())) {
      setError(`“${value}” is already in the list.`);
      return;
    }
    if (items.length >= config.max) {
      setError(`The list holds at most ${String(config.max)}.`);
      return;
    }
    setItems([...items, value]);
    setDraft('');
    setError(null);
    setDone(false);
  };

  const save = async () => {
    setError(null);
    try {
      await update.mutateAsync({ [config.field]: items });
      await reloadUser();
      setDone(true);
    } catch (err) {
      const apiError = toApiError(err);
      setError(apiError.fields?.[config.field]?.[0] ?? apiError.message);
    }
  };

  const inputId = `add-${config.field}`;
  return (
    <Panel title={config.title} description={config.description}>
      <div className="space-y-4">
        {items.length === 0 ? (
          <p className="text-sm text-gray-500">None yet. Add the ones your team uses.</p>
        ) : (
          <ul className="flex flex-wrap gap-2" aria-label={config.title}>
            {items.map((item) => (
              <li
                key={item}
                className="inline-flex items-center gap-1 rounded-full bg-gray-100 py-1 pr-1 pl-3 text-sm font-medium text-gray-800 ring-1 ring-gray-200 ring-inset"
              >
                {item}
                <button
                  type="button"
                  aria-label={`Remove ${item}`}
                  disabled={items.length <= config.min}
                  onClick={() => {
                    setItems(items.filter((i) => i !== item));
                    setDone(false);
                  }}
                  className="grid size-7 place-items-center rounded-full text-gray-500 hover:bg-gray-200 hover:text-gray-900 disabled:opacity-40"
                >
                  <CloseIcon className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <label htmlFor={inputId} className="sr-only">
            {config.addLabel}
          </label>
          <input
            id={inputId}
            value={draft}
            maxLength={60}
            placeholder={config.addLabel}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(null);
            }}
            className="block min-h-10 w-full max-w-sm rounded-lg border border-gray-300 bg-white px-3 text-base placeholder:text-gray-400 focus:border-brand-500 focus:outline-2 focus:outline-brand-500 sm:text-sm"
          />
          <Button type="submit" variant="secondary" disabled={!draft.trim()}>
            <PlusIcon className="size-4" />
            Add
          </Button>
        </form>
        {error && <Alert tone="error">{error}</Alert>}
        <div className="flex flex-wrap items-center gap-3 border-t border-gray-100 pt-4">
          <Button loading={update.isPending} disabled={!changed} onClick={() => void save()}>
            Save {config.title.toLowerCase()}
          </Button>
          {changed && (
            <Button
              variant="ghost"
              onClick={() => {
                setItems(saved);
                setError(null);
              }}
            >
              Undo changes
            </Button>
          )}
          {done && !changed && (
            <span role="status" className="text-sm font-medium text-status-won-text">
              Saved.
            </span>
          )}
        </div>
      </div>
    </Panel>
  );
}

/** SET-2. Removing or renaming an entry never changes leads that already use it. */
export function ListsPanel({ settings }: { settings: BusinessSettings }) {
  return (
    <div className="space-y-6">
      <p className="text-sm text-gray-600">
        Changing a list never rewrites existing leads: a lead keeps the source or reason it already
        has.
      </p>
      {LISTS.map((config) => (
        <ListEditor key={config.field} config={config} saved={settings[config.field]} />
      ))}
    </div>
  );
}

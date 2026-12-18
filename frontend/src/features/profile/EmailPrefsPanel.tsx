import { useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Panel } from '../../components/ui/Panel';
import { Switch } from '../../components/ui/Switch';
import { client } from '../../lib/api/client';
import { toApiError } from '../../lib/api/errors';
import { useAuth } from '../auth/authContext';
import type { EmailPrefs } from '../auth/types';

const ROWS: { key: keyof EmailPrefs; title: string; text: string }[] = [
  {
    key: 'followUpReminders',
    title: 'Follow-up reminders',
    text: 'An email 15 minutes before each follow-up is due.',
  },
  {
    key: 'dailyDigest',
    title: 'Morning summary',
    text: "At 9:00, today's follow-ups and anything overdue.",
  },
];

/** The signed-in person's email settings (PRD FUP-3, FUP-4). In-app alerts stay on either way. */
export function EmailPrefsPanel() {
  const { state, reloadUser } = useAuth();
  const [saving, setSaving] = useState<keyof EmailPrefs | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (state.status !== 'authenticated') return null;
  const prefs = state.user.emailPrefs;

  const change = async (key: keyof EmailPrefs, value: boolean) => {
    setSaving(key);
    setError(null);
    try {
      await client.patch('/users/me/email-prefs', { [key]: value });
      await reloadUser();
    } catch (err) {
      setError(toApiError(err).message);
    } finally {
      setSaving(null);
    }
  };

  return (
    <Panel title="Notifications" description="Emails Scoop sends you.">
      <ul className="divide-y divide-gray-100">
        {ROWS.map((row) => (
          <li
            key={row.key}
            className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
          >
            <div>
              <p id={`email-${row.key}`} className="text-sm font-semibold text-gray-900">
                {row.title}
              </p>
              <p className="text-sm text-gray-600">{row.text}</p>
            </div>
            <Switch
              checked={prefs[row.key]}
              onChange={(next) => void change(row.key, next)}
              labelledBy={`email-${row.key}`}
              disabled={saving !== null}
            />
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-gray-500">Alerts in the app stay on either way.</p>
      {error && (
        <div className="mt-3">
          <Alert tone="error">{error}</Alert>
        </div>
      )}
    </Panel>
  );
}

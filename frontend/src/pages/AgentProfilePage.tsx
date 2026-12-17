import { useState } from 'react';
import { Alert } from '../components/ui/Alert';
import { Avatar } from '../components/ui/Avatar';
import { PageHeader, Panel } from '../components/ui/Panel';
import { useAuth } from '../features/auth/authContext';
import { setMyAvailability } from '../features/team/api';
import { LogoutButton } from '../layouts/LogoutButton';
import { toApiError } from '../lib/api/errors';

export function AgentProfilePage() {
  const { state, logout, reloadUser } = useAuth();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (state.status !== 'authenticated') return null;
  const { user } = state;
  const available = user.availability === 'available';

  const toggle = async () => {
    setSaving(true);
    setError(null);
    try {
      await setMyAvailability(available ? 'away' : 'available');
      await reloadUser();
    } catch (err) {
      setError(toApiError(err).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="space-y-4">
      <PageHeader title="Profile" />
      <Panel as="div" bodyClassName="p-4 md:p-5">
        <div className="flex items-center gap-4">
          <Avatar name={user.name} size="lg" />
          <div className="min-w-0">
            <p className="truncate text-lg font-semibold text-gray-900">{user.name}</p>
            <p className="truncate text-sm text-gray-600">{user.email}</p>
            <p className="truncate text-sm text-gray-500">Agent · {user.tenant.name}</p>
          </div>
        </div>
      </Panel>

      <Panel title="Availability">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p id="availability-label" className="text-sm font-semibold text-gray-900">
              {available ? 'Available' : 'Away'}
            </p>
            <p className="text-sm text-gray-600">
              {available ? 'You receive new leads.' : 'You receive no new leads while away.'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={available}
            aria-labelledby="availability-label"
            disabled={saving}
            onClick={() => void toggle()}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${
              available ? 'bg-status-won' : 'bg-gray-300'
            }`}
          >
            <span
              className={`inline-block size-5 rounded-full bg-white shadow transition-transform ${
                available ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
        {error && (
          <div className="mt-3">
            <Alert tone="error">{error}</Alert>
          </div>
        )}
      </Panel>

      <LogoutButton
        onLogout={logout}
        className="w-full justify-center border border-gray-300 bg-white"
      />
    </section>
  );
}

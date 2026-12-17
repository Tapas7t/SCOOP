import { useState } from 'react';
import { LogoutIcon } from '../components/icons';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { useAuth } from '../features/auth/authContext';
import { setMyAvailability } from '../features/team/api';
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
      <h1 className="text-xl font-semibold">Profile</h1>
      <dl className="divide-y divide-slate-200 rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
        {[
          ['Name', user.name],
          ['Email', user.email],
          ['Business', user.tenant.name],
        ].map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4 px-4 py-3 text-sm">
            <dt className="text-slate-500">{label}</dt>
            <dd className="truncate font-medium text-slate-900">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p id="availability-label" className="text-sm font-medium text-slate-900">
              {available ? 'Available' : 'Away'}
            </p>
            <p className="text-sm text-slate-500">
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
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-60 ${
              available ? 'bg-emerald-500' : 'bg-slate-300'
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
      </div>
      <Button variant="secondary" fullWidth onClick={() => void logout()}>
        <LogoutIcon />
        Log out
      </Button>
    </section>
  );
}

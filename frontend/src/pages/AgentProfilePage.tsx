import { LogoutIcon } from '../components/icons';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { useAuth } from '../features/auth/authContext';

export function AgentProfilePage() {
  const { state, logout } = useAuth();
  if (state.status !== 'authenticated') return null;
  const { user } = state;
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
        <div className="flex justify-between gap-4 px-4 py-3 text-sm">
          <dt className="text-slate-500">Availability</dt>
          <dd>
            <Badge tone={user.availability === 'available' ? 'green' : 'slate'}>
              {user.availability === 'available' ? 'Available' : 'Away'}
            </Badge>
          </dd>
        </div>
      </dl>
      <Button variant="secondary" fullWidth onClick={() => void logout()}>
        <LogoutIcon />
        Log out
      </Button>
    </section>
  );
}

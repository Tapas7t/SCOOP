// TEAM-6: someone created with a temporary password lands here after their first login and
// can't use anything else (the API refuses with PASSWORD_CHANGE_REQUIRED) until it's changed.
import { Navigate, useNavigate } from 'react-router';
import { Button } from '../../../components/ui/Button';
import { useToast } from '../../../components/ui/toastContext';
import { AuthCard } from '../AuthCard';
import { useAuth } from '../authContext';
import { ChangePasswordForm } from '../ChangePasswordForm';
import { homePathFor } from '../types';

export function ChangePasswordPage() {
  const { state, reloadUser, logout } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  if (state.status !== 'authenticated') return <Navigate to="/login" replace />;
  const { user } = state;
  if (!user.mustChangePassword) return <Navigate to={homePathFor(user.role)} replace />;

  return (
    <AuthCard
      title="Set your own password"
      subtitle={`Welcome to ${user.tenant.name}, ${user.name.split(' ')[0] ?? user.name}. Replace the temporary password your admin gave you.`}
      footer={
        <Button variant="ghost" size="sm" onClick={() => void logout()}>
          Log out
        </Button>
      }
    >
      <ChangePasswordForm
        currentLabel="Temporary password"
        submitLabel="Save and continue"
        onDone={async () => {
          await reloadUser();
          toast({ title: 'Password saved' });
          void navigate(homePathFor(user.role), { replace: true });
        }}
      />
    </AuthCard>
  );
}

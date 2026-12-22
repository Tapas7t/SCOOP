import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { Link, Navigate } from 'react-router';
import { BackLink } from '../../../components/ui/BackLink';
import { Alert } from '../../../components/ui/Alert';
import { Avatar } from '../../../components/ui/Avatar';
import { Button } from '../../../components/ui/Button';
import { SkeletonBlock } from '../../../components/ui/Skeleton';
import { TextField } from '../../../components/ui/TextField';
import { toApiError } from '../../../lib/api/errors';
import { applyServerFieldErrors } from '../../../lib/forms';
import { acceptInvite, previewInvite } from '../api';
import { AuthCard } from '../AuthCard';
import { useAuth } from '../authContext';
import { ConfirmPasswordField, NewPasswordField } from '../NewPasswordFields';
import { type AcceptInviteValues, acceptInviteSchema } from '../schemas';
import { useHashToken } from '../useHashToken';

const INVALID_LINK =
  'This invite link is invalid or has expired. Ask your admin to send a new one.';

function InvalidLink({ message = INVALID_LINK }: { message?: string }) {
  return (
    <AuthCard title="Invite link not valid">
      <Alert tone="error">{message}</Alert>
      <BackLink to="/login" label="Back to log in" className="mt-4" />
    </AuthCard>
  );
}

/**
 * Someone else is signed in on this browser. Ask before ending their session, instead of
 * silently signing them out when the invite is accepted.
 */
function SignedInAsSomeoneElse({
  name,
  email,
  onContinue,
}: {
  name: string;
  email: string;
  onContinue: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <AuthCard
      title="You're already signed in"
      subtitle="This invite is for someone joining the team."
    >
      <div className="flex items-center gap-3">
        <Avatar name={name} size="md" />
        <div className="min-w-0 text-sm">
          <p className="font-semibold text-gray-900">{name}</p>
          <p className="truncate text-gray-600">{email}</p>
        </div>
      </div>
      <p className="mt-4 text-sm text-gray-700">
        You're signed in as {name}. Sign out and continue?
      </p>
      <div className="mt-6 flex flex-col gap-2">
        <Button
          fullWidth
          loading={busy}
          onClick={() => {
            setBusy(true);
            void onContinue().finally(() => {
              setBusy(false);
            });
          }}
        >
          Sign out and continue
        </Button>
        <Link
          to="/"
          className="inline-flex min-h-10 items-center justify-center rounded-lg text-sm font-semibold text-gray-700 hover:bg-gray-100"
        >
          Stay signed in
        </Link>
      </div>
    </AuthCard>
  );
}

/** Backend link: `${CLIENT_URL}/accept-invite#token=...` (72 h, single use). */
export function AcceptInvitePage() {
  const token = useHashToken();
  const { state, logout } = useAuth();
  const [done, setDone] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const preview = useQuery({
    queryKey: ['invite-preview', token],
    queryFn: () => previewInvite(token ?? ''),
    enabled: token !== null,
    retry: false,
    staleTime: Infinity,
  });
  const {
    register,
    handleSubmit,
    setError,
    reset,
    control,
    formState: { errors, isSubmitting },
  } = useForm<AcceptInviteValues>({
    resolver: zodResolver(acceptInviteSchema),
    mode: 'onTouched',
    defaultValues: { name: '', password: '', confirmPassword: '' },
  });
  const [password, confirmPassword] = useWatch({ control, name: ['password', 'confirmPassword'] });

  // Pre-fill the name the admin typed in the invite; the person can still change it.
  const invitedName = preview.data?.name;
  useEffect(() => {
    if (invitedName !== undefined) reset({ name: invitedName, password: '', confirmPassword: '' });
  }, [invitedName, reset]);

  if (done) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ message: 'Your password is set. Log in to continue.' }}
      />
    );
  }
  if (token === null) return <InvalidLink />;
  if (state.status === 'authenticated') {
    return (
      <SignedInAsSomeoneElse
        name={state.user.name}
        email={state.user.email ?? state.user.phone ?? ''}
        onContinue={logout}
      />
    );
  }
  if (preview.isPending) {
    return (
      <AuthCard title="Join your team on Scoop">
        <SkeletonBlock label="Checking your invite" rows={3} />
      </AuthCard>
    );
  }
  if (preview.isError) {
    const apiError = toApiError(preview.error);
    return (
      <InvalidLink
        message={apiError.code === 'TENANT_SUSPENDED' ? apiError.message : INVALID_LINK}
      />
    );
  }

  const invite = preview.data;
  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await acceptInvite({ token, name: values.name.trim(), password: values.password });
      setDone(true);
    } catch (error) {
      const apiError = toApiError(error);
      if (
        apiError.code === 'VALIDATION_ERROR' &&
        applyServerFieldErrors(apiError.fields, setError, ['name', 'password'])
      ) {
        return;
      }
      setFormError(
        apiError.code === 'INVALID_REQUEST' || apiError.code === 'VALIDATION_ERROR'
          ? INVALID_LINK
          : apiError.message,
      );
    }
  });

  return (
    <AuthCard
      title={`Join ${invite.businessName} on Scoop`}
      subtitle={`You're invited as ${invite.role === 'admin' ? 'an admin' : 'an agent'}. Check your name and set a password to finish.`}
    >
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
        {formError && <Alert tone="error">{formError}</Alert>}
        <div className="text-sm">
          <p className="font-medium text-gray-700">Email</p>
          <p className="mt-1 text-gray-900">{invite.email}</p>
        </div>
        <TextField
          label="Your name"
          autoComplete="name"
          error={errors.name?.message}
          {...register('name')}
        />
        <NewPasswordField
          label="Password"
          typed={password}
          error={errors.password?.message}
          {...register('password')}
        />
        <ConfirmPasswordField
          label="Confirm password"
          password={password}
          typed={confirmPassword}
          error={errors.confirmPassword?.message}
          {...register('confirmPassword')}
        />
        <Button type="submit" fullWidth loading={isSubmitting}>
          Set password
        </Button>
      </form>
    </AuthCard>
  );
}

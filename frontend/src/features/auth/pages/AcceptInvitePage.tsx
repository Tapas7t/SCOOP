import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, Navigate } from 'react-router';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { TextField } from '../../../components/ui/TextField';
import { toApiError } from '../../../lib/api/errors';
import { applyServerFieldErrors } from '../../../lib/forms';
import { acceptInvite } from '../api';
import { AuthCard } from '../AuthCard';
import { useAuth } from '../authContext';
import { type AcceptInviteValues, acceptInviteSchema } from '../schemas';
import { useHashToken } from '../useHashToken';

const INVALID_LINK =
  'This invite link is invalid or has expired. Ask your admin to send a new one.';

/** Backend link: `${CLIENT_URL}/accept-invite#token=...` (72 h, single use). */
export function AcceptInvitePage() {
  const token = useHashToken();
  const { state, logout } = useAuth();
  const [done, setDone] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<AcceptInviteValues>({ resolver: zodResolver(acceptInviteSchema), mode: 'onTouched' });

  if (done) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ message: 'Your password is set. Log in to continue.' }}
      />
    );
  }

  if (token === null) {
    return (
      <AuthCard title="Invite link not valid">
        <Alert tone="error">{INVALID_LINK}</Alert>
        <Link to="/login" className="mt-4 inline-block text-sm font-medium text-brand-600">
          Go to log in
        </Link>
      </AuthCard>
    );
  }

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await acceptInvite({ token, name: values.name.trim(), password: values.password });
      // Someone else may be signed in on this browser: end that session so the login page
      // shows instead of bouncing into their account.
      if (state.status === 'authenticated') await logout();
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
    <AuthCard title="Join your team on Scoop" subtitle="Set your name and a password to finish.">
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
        {formError && <Alert tone="error">{formError}</Alert>}
        <TextField
          label="Your name"
          autoComplete="name"
          error={errors.name?.message}
          {...register('name')}
        />
        <TextField
          label="Password"
          type="password"
          autoComplete="new-password"
          hint="At least 8 characters."
          error={errors.password?.message}
          {...register('password')}
        />
        <TextField
          label="Confirm password"
          type="password"
          autoComplete="new-password"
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

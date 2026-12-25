import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { Link, Navigate } from 'react-router';
import { BackLink } from '../../../components/ui/BackLink';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { toApiError } from '../../../lib/api/errors';
import { applyServerFieldErrors } from '../../../lib/forms';
import { resetPassword } from '../api';
import { AuthCard } from '../AuthCard';
import { useAuth } from '../authContext';
import { ConfirmPasswordField, NewPasswordField } from '../NewPasswordFields';
import { type SetPasswordValues, setPasswordSchema } from '../schemas';
import { useHashToken } from '../useHashToken';

/** Backend link: `${CLIENT_URL}/reset-password#token=...` (1 h, single use). */
export function ResetPasswordPage() {
  const token = useHashToken();
  const { state, logout } = useAuth();
  const [done, setDone] = useState(false);
  const [linkInvalid, setLinkInvalid] = useState(token === null);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors, isSubmitting },
  } = useForm<SetPasswordValues>({
    resolver: zodResolver(setPasswordSchema),
    mode: 'onTouched',
    defaultValues: { password: '', confirmPassword: '' },
  });
  const [password, confirmPassword] = useWatch({ control, name: ['password', 'confirmPassword'] });

  if (done) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ message: 'Password updated. Log in with your new password.' }}
      />
    );
  }

  if (linkInvalid || token === null) {
    return (
      <AuthCard title="Reset link not valid">
        <Alert tone="error">This reset link is invalid or has expired. Request a new one.</Alert>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <BackLink to="/login" label="Back to log in" />
          <Link to="/forgot-password" className="text-sm font-medium text-brand-600">
            Request a new link
          </Link>
        </div>
      </AuthCard>
    );
  }

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await resetPassword({ token, password: values.password });
      // Someone else may be signed in on this browser: end that session so the login page
      // shows instead of bouncing into their account.
      if (state.status === 'authenticated') await logout();
      setDone(true);
    } catch (error) {
      const apiError = toApiError(error);
      if (apiError.code === 'INVALID_REQUEST') {
        setLinkInvalid(true);
        return;
      }
      if (!applyServerFieldErrors(apiError.fields, setError, ['password'])) {
        setFormError(apiError.message);
      }
    }
  });

  return (
    <AuthCard title="Choose a new password" subtitle="You'll be signed out of other devices.">
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
        {formError && <Alert tone="error">{formError}</Alert>}
        <NewPasswordField
          label="New password"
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
          Update password
        </Button>
      </form>
    </AuthCard>
  );
}

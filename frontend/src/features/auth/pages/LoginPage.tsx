import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, Navigate, useLocation } from 'react-router';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { FullPageSpinner } from '../../../components/ui/Spinner';
import { TextField } from '../../../components/ui/TextField';
import { toApiError } from '../../../lib/api/errors';
import { applyServerFieldErrors } from '../../../lib/forms';
import { AuthCard } from '../AuthCard';
import { useAuth } from '../authContext';
import { loginErrorMessage } from '../messages';
import { type LoginValues, loginSchema } from '../schemas';
import { canVisit, homePathFor } from '../types';

interface LocationState {
  from?: string;
  message?: string;
}

export function LoginPage() {
  const { state, notice, login } = useAuth();
  const location = useLocation();
  const { from, message } = (location.state ?? {}) as LocationState;
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({ resolver: zodResolver(loginSchema), mode: 'onTouched' });

  if (state.status === 'loading') return <FullPageSpinner label="Loading your session" />;
  if (state.status === 'authenticated') {
    // Back to the page they asked for, if their role may see it; otherwise their home.
    const target =
      from !== undefined && canVisit(state.user.role, from) ? from : homePathFor(state.user.role);
    return <Navigate to={target} replace />;
  }

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await login(values.email.trim(), values.password);
    } catch (error) {
      const apiError = toApiError(error);
      if (
        apiError.code === 'VALIDATION_ERROR' &&
        applyServerFieldErrors(apiError.fields, setError, ['email', 'password'])
      ) {
        return;
      }
      setFormError(loginErrorMessage(apiError));
    }
  });

  return (
    <AuthCard
      title="Log in to Scoop"
      subtitle="Use the email your business invited you with."
      footer={
        <Link to="/platform/login" className="hover:text-slate-900">
          Platform owner? Log in here
        </Link>
      }
    >
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
        {formError === null && (message ?? notice) && (
          <Alert tone="info">{message ?? notice}</Alert>
        )}
        {formError && <Alert tone="error">{formError}</Alert>}
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          error={errors.email?.message}
          {...register('email')}
        />
        <TextField
          label="Password"
          type="password"
          autoComplete="current-password"
          error={errors.password?.message}
          {...register('password')}
        />
        <div className="flex justify-end">
          <Link
            to="/forgot-password"
            className="text-sm font-medium text-brand-600 hover:text-brand-700"
          >
            Forgot password?
          </Link>
        </div>
        <Button type="submit" fullWidth loading={isSubmitting}>
          Log in
        </Button>
      </form>
    </AuthCard>
  );
}

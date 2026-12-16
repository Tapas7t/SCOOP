import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, Navigate } from 'react-router';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { TextField } from '../../../components/ui/TextField';
import { toApiError } from '../../../lib/api/errors';
import { applyServerFieldErrors } from '../../../lib/forms';
import { AuthCard } from '../../auth/AuthCard';
import { loginErrorMessage } from '../../auth/messages';
import { type LoginValues, loginSchema } from '../../auth/schemas';
import { usePlatformAuth } from '../platformAuthContext';

export function PlatformLoginPage() {
  const { admin, notice, login } = usePlatformAuth();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({ resolver: zodResolver(loginSchema), mode: 'onTouched' });

  if (admin !== null) return <Navigate to="/platform" replace />;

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
      title="Platform owner"
      subtitle="Manage the businesses on Scoop."
      footer={
        <Link to="/login" className="hover:text-slate-900">
          Not the platform owner? Log in to your business
        </Link>
      }
    >
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
        {formError === null && notice && <Alert tone="warning">{notice}</Alert>}
        {formError && <Alert tone="error">{formError}</Alert>}
        <TextField
          label="Email"
          type="email"
          autoComplete="username"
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
        <Button type="submit" fullWidth loading={isSubmitting}>
          Log in
        </Button>
      </form>
    </AuthCard>
  );
}

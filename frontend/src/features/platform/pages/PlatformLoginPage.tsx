import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, Navigate } from 'react-router';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { PasswordField } from '../../../components/ui/PasswordField';
import { FullPageSpinner } from '../../../components/ui/Spinner';
import { TextField } from '../../../components/ui/TextField';
import { toApiError } from '../../../lib/api/errors';
import { applyServerFieldErrors } from '../../../lib/forms';
import { AuthCard } from '../../auth/AuthCard';
import { loginErrorMessage } from '../../auth/messages';
import { z } from 'zod';
import { emailField } from '../../auth/schemas';
import { usePlatformAuth } from '../platformAuthContext';

const platformLoginSchema = z.object({
  email: emailField,
  password: z.string().min(1, 'Enter your password'),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app'),
});
type PlatformLoginValues = z.input<typeof platformLoginSchema>;

function platformErrorMessage(error: ReturnType<typeof toApiError>): string {
  if (error.code === 'INVALID_CREDENTIALS') return 'Incorrect email, password or code.';
  if (error.code === 'MFA_SETUP_REQUIRED') {
    return 'Two-factor sign-in is not set up for this account yet. Ask whoever runs the server to reset your authenticator key.';
  }
  return loginErrorMessage(error);
}

/** Platform owner sign-in: email, password and an authenticator code (TOTP). */
export function PlatformLoginPage() {
  const { status, notice, login } = usePlatformAuth();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<PlatformLoginValues>({
    resolver: zodResolver(platformLoginSchema),
    mode: 'onTouched',
  });

  if (status === 'loading') return <FullPageSpinner label="Loading your session" />;
  if (status === 'signedIn') return <Navigate to="/platform" replace />;

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await login(values.email.trim(), values.password, values.code.trim());
    } catch (error) {
      const apiError = toApiError(error);
      if (
        apiError.code === 'VALIDATION_ERROR' &&
        applyServerFieldErrors(apiError.fields, setError, ['email', 'password', 'code'])
      ) {
        return;
      }
      setFormError(platformErrorMessage(apiError));
    }
  });

  return (
    <AuthCard
      title="Platform owner"
      subtitle="Manage the businesses on Scoop."
      footer={
        <Link to="/login" className="hover:text-gray-900">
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
        <PasswordField
          label="Password"
          autoComplete="current-password"
          error={errors.password?.message}
          {...register('password')}
        />
        <TextField
          label="Authenticator code"
          hint="The 6-digit code in your authenticator app."
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          error={errors.code?.message}
          {...register('code')}
        />
        <Button type="submit" fullWidth loading={isSubmitting}>
          Log in
        </Button>
      </form>
    </AuthCard>
  );
}

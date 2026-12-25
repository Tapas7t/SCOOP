import { PasswordField } from '../../../components/ui/PasswordField';
import { ArrowRightIcon } from '../../../components/icons';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { FullPageSpinner } from '../../../components/ui/Spinner';
import { TextField } from '../../../components/ui/TextField';
import { toApiError } from '../../../lib/api/errors';
import { applyServerFieldErrors } from '../../../lib/forms';
import { AuthCard } from '../AuthCard';
import { resendVerification } from '../api';
import { useAuth } from '../authContext';
import { loginErrorMessage, resendErrorMessage } from '../messages';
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
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);
  /** EMAIL_NOT_VERIFIED: the signed-up owner's email, so they can ask for a new link. */
  const [unverified, setUnverified] = useState<string | null>(null);
  /** Why: the business may also have been rejected in the meantime. */
  const [unverifiedText, setUnverifiedText] = useState('');
  const [resent, setResent] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const {
    register,
    handleSubmit,
    getValues,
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
    setUnverified(null);
    setResent(null);
    const identifier = values.identifier.trim();
    try {
      await login(identifier, values.password);
    } catch (error) {
      const apiError = toApiError(error);
      if (
        apiError.code === 'VALIDATION_ERROR' &&
        applyServerFieldErrors(apiError.fields, setError, ['identifier', 'password'])
      ) {
        return;
      }
      // A signed-up owner whose business isn't open yet (AUTH-10).
      if (apiError.code === 'TENANT_PENDING') {
        void navigate('/signup/waiting', { state: { verified: true } });
        return;
      }
      if (apiError.code === 'EMAIL_NOT_VERIFIED') {
        setUnverified(identifier.includes('@') ? identifier : '');
        setUnverifiedText(apiError.message);
        return;
      }
      setFormError(loginErrorMessage(apiError));
    }
  });

  const resend = async () => {
    if (!unverified) return;
    // The address may have been corrected since the log-in attempt.
    const current = getValues('identifier').trim();
    setResending(true);
    setFormError(null);
    try {
      setResent(await resendVerification(current.includes('@') ? current : unverified));
    } catch (error) {
      setFormError(resendErrorMessage(toApiError(error)));
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthCard
      title="Log in to Scoop"
      subtitle="Use your email or phone number."
      footer={
        <p>
          New to Scoop?{' '}
          <Link to="/signup" className="font-semibold text-brand-600 hover:text-brand-700">
            Create a business account
          </Link>
        </p>
      }
    >
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
        {formError === null && (message ?? notice) && (
          <Alert tone="info">{message ?? notice}</Alert>
        )}
        {formError && <Alert tone="error">{formError}</Alert>}
        {unverified !== null && (
          <Alert tone="warning">
            <p>{unverifiedText}</p>
            {resent ? (
              <p className="mt-2">{resent}</p>
            ) : (
              unverified !== '' && (
                <button
                  type="button"
                  onClick={() => void resend()}
                  disabled={resending}
                  className="mt-2 font-semibold underline underline-offset-2 hover:no-underline disabled:opacity-60"
                >
                  {resending ? 'Sending…' : 'Send me a new link'}
                </button>
              )
            )}
          </Alert>
        )}
        <TextField
          label="Email or phone number"
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          error={errors.identifier?.message}
          {...register('identifier')}
        />
        <PasswordField
          label="Password"
          autoComplete="current-password"
          error={errors.password?.message}
          {...register('password')}
        />
        <div className="flex justify-end">
          <Link
            to="/forgot-password"
            className="text-sm font-medium text-brand-600 hover:text-brand-700 max-md:-my-3 max-md:py-3"
          >
            Forgot password?
          </Link>
        </div>
        <Button
          type="submit"
          size="lg"
          fullWidth
          loading={isSubmitting}
          className="bg-linear-to-r from-brand-600 to-brand-500 shadow-sm shadow-brand-600/25 hover:from-brand-700 hover:to-brand-600"
        >
          Log in
          {!isSubmitting && <ArrowRightIcon className="size-4.5" />}
        </Button>
      </form>
    </AuthCard>
  );
}

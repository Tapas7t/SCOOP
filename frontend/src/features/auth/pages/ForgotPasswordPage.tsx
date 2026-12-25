import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { BackLink } from '../../../components/ui/BackLink';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { TextField } from '../../../components/ui/TextField';
import { toApiError } from '../../../lib/api/errors';
import { applyServerFieldErrors } from '../../../lib/forms';
import { forgotPassword } from '../api';
import { AuthCard } from '../AuthCard';
import { type ForgotPasswordValues, forgotPasswordSchema } from '../schemas';

export function ForgotPasswordPage() {
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordValues>({ resolver: zodResolver(forgotPasswordSchema) });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      // The API answers the same way whether or not the account exists.
      setSentMessage(await forgotPassword(values.email.trim()));
    } catch (error) {
      const apiError = toApiError(error);
      if (!applyServerFieldErrors(apiError.fields, setError, ['email'])) {
        setFormError(apiError.message);
      }
    }
  });

  return (
    <AuthCard
      title="Reset your password"
      subtitle="We'll email you a link to choose a new password."
      footer={<BackLink to="/login" label="Back to log in" />}
    >
      {sentMessage ? (
        <Alert tone="success">{sentMessage} The link expires in 15 minutes.</Alert>
      ) : (
        <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
          {formError && <Alert tone="error">{formError}</Alert>}
          <TextField
            label="Email"
            type="email"
            autoComplete="email"
            inputMode="email"
            error={errors.email?.message}
            {...register('email')}
          />
          <Button type="submit" fullWidth loading={isSubmitting}>
            Send reset link
          </Button>
        </form>
      )}
    </AuthCard>
  );
}

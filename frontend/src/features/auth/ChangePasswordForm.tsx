// Change your own password (TEAM-6). Used on the forced first-login screen and on My profile.
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { PasswordField } from '../../components/ui/PasswordField';
import { toApiError } from '../../lib/api/errors';
import { applyServerFieldErrors } from '../../lib/forms';
import { changePassword } from './api';
import { ConfirmPasswordField, NewPasswordField } from './NewPasswordFields';
import { type ChangePasswordValues, changePasswordSchema } from './schemas';

export function ChangePasswordForm({
  currentLabel = 'Current password',
  submitLabel = 'Change password',
  onDone,
  onCancel,
}: {
  currentLabel?: string;
  submitLabel?: string;
  onDone: () => void | Promise<void>;
  onCancel?: () => void;
}) {
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors, isSubmitting },
  } = useForm<ChangePasswordValues>({
    resolver: zodResolver(changePasswordSchema),
    mode: 'onTouched',
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });

  const [newPassword, confirmPassword] = useWatch({
    control,
    name: ['newPassword', 'confirmPassword'],
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await changePassword({
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      });
      await onDone();
    } catch (error) {
      const apiError = toApiError(error);
      if (!applyServerFieldErrors(apiError.fields, setError, ['currentPassword', 'newPassword'])) {
        setFormError(apiError.message);
      }
    }
  });

  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
      {formError && <Alert tone="error">{formError}</Alert>}
      <PasswordField
        label={currentLabel}
        autoComplete="current-password"
        error={errors.currentPassword?.message}
        {...register('currentPassword')}
      />
      <NewPasswordField
        label="New password"
        typed={newPassword}
        error={errors.newPassword?.message}
        {...register('newPassword')}
      />
      <ConfirmPasswordField
        label="Confirm new password"
        password={newPassword}
        typed={confirmPassword}
        error={errors.confirmPassword?.message}
        {...register('confirmPassword')}
      />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" loading={isSubmitting} fullWidth={onCancel === undefined}>
          {submitLabel}
        </Button>
        {onCancel && (
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

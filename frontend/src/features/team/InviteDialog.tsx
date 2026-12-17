import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { SelectField } from '../../components/ui/SelectField';
import { TextField } from '../../components/ui/TextField';
import { toApiError } from '../../lib/api/errors';
import { applyServerFieldErrors } from '../../lib/forms';
import { emailField } from '../auth/schemas';
import { useInviteMember } from './api';

const inviteSchema = z.object({
  name: z.string().trim().min(1, 'Enter their name').max(100, 'Use at most 100 characters'),
  email: emailField,
  role: z.enum(['agent', 'admin']),
});
type InviteValues = z.input<typeof inviteSchema>;

export function InviteDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const invite = useInviteMember();
  const [result, setResult] = useState<{ tone: 'success' | 'warning'; text: string } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<InviteValues>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { name: '', email: '', role: 'agent' },
  });

  const close = () => {
    reset();
    setResult(null);
    setFormError(null);
    onClose();
  };

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const data = await invite.mutateAsync({
        name: values.name.trim(),
        email: values.email.trim(),
        role: values.role,
      });
      setResult(
        data.inviteEmailSent
          ? {
              tone: 'success',
              text: `${data.resent ? 'Invite sent again' : 'Invite sent'} to ${data.member.email}. The link works for 72 hours.`,
            }
          : {
              tone: 'warning',
              text: `${data.member.email} was added, but the invite email could not be sent. Try again later.`,
            },
      );
      reset();
    } catch (error) {
      const apiError = toApiError(error);
      if (apiError.code === 'CONFLICT') {
        setError('email', { type: 'server', message: 'This email already has a Scoop account' });
        return;
      }
      if (!applyServerFieldErrors(apiError.fields, setError, ['name', 'email', 'role'])) {
        setFormError(apiError.message);
      }
    }
  });

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Invite a team member"
      description="They get an email link to set their password."
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            {result ? 'Done' : 'Cancel'}
          </Button>
          <Button type="submit" form="invite-form" loading={isSubmitting}>
            Send invite
          </Button>
        </>
      }
    >
      <form id="invite-form" onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-4">
        {result && <Alert tone={result.tone}>{result.text}</Alert>}
        {formError && <Alert tone="error">{formError}</Alert>}
        <TextField
          label="Name"
          autoComplete="off"
          error={errors.name?.message}
          {...register('name')}
        />
        <TextField
          label="Email"
          type="email"
          inputMode="email"
          autoComplete="off"
          error={errors.email?.message}
          {...register('email')}
        />
        <SelectField label="Role" error={errors.role?.message} {...register('role')}>
          <option value="agent">Agent: works their own leads</option>
          <option value="admin">Admin: manages the business</option>
        </SelectField>
      </form>
    </Dialog>
  );
}

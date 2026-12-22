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
import { optionalPhoneField } from '../../lib/phone';
import { useAuth } from '../auth/authContext';
import { useUpdateMember } from './api';
import type { TeamMember } from './types';

const editSchema = (country: string, savedPhone: string | null) =>
  z.object({
    name: z.string().trim().min(1, 'Enter a name').max(100, 'Use at most 100 characters'),
    phone: optionalPhoneField(country, savedPhone),
    role: z.enum(['agent', 'admin']),
    availability: z.enum(['available', 'away']),
    leadCap: z
      .string()
      .trim()
      .refine((v) => v === '' || (/^\d+$/.test(v) && Number(v) <= 10_000), {
        error: 'A whole number up to 10,000, or empty for the business default',
      }),
  });
type EditValues = z.input<ReturnType<typeof editSchema>>;

export function EditMemberDialog({ member, onClose }: { member: TeamMember; onClose: () => void }) {
  const { state } = useAuth();
  const country = state.status === 'authenticated' ? state.user.tenant.country : 'IN';
  const update = useUpdateMember();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<EditValues>({
    resolver: zodResolver(editSchema(country, member.phone)),
    defaultValues: {
      name: member.name,
      phone: member.phone ?? '',
      role: member.role,
      availability: member.availability,
      leadCap: member.leadCap === null ? '' : String(member.leadCap),
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await update.mutateAsync({
        id: member.id,
        name: values.name.trim(),
        phone: values.phone.trim() === '' ? null : values.phone.trim(),
        role: values.role,
        availability: values.availability,
        leadCap: values.leadCap.trim() === '' ? null : Number(values.leadCap),
      });
      onClose();
    } catch (error) {
      const apiError = toApiError(error);
      if (apiError.code === 'CANNOT_SELF_DEMOTE') {
        setError('role', { type: 'server', message: apiError.message });
        return;
      }
      if (
        !applyServerFieldErrors(apiError.fields, setError, [
          'name',
          'phone',
          'role',
          'availability',
          'leadCap',
        ])
      ) {
        setFormError(apiError.message);
      }
    }
  });

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Edit ${member.name}`}
      description={member.email ?? member.phone ?? undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="edit-member-form" loading={isSubmitting}>
            Save changes
          </Button>
        </>
      }
    >
      <form
        id="edit-member-form"
        onSubmit={(e) => void onSubmit(e)}
        noValidate
        className="space-y-4"
      >
        {formError && <Alert tone="error">{formError}</Alert>}
        <TextField label="Name" error={errors.name?.message} {...register('name')} />
        <TextField
          label="Phone"
          type="tel"
          inputMode="tel"
          hint="Numbers without a country code use the business's country."
          error={errors.phone?.message}
          {...register('phone')}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label="Role" error={errors.role?.message} {...register('role')}>
            <option value="agent">Agent</option>
            <option value="admin">Admin</option>
          </SelectField>
          <SelectField
            label="Availability"
            error={errors.availability?.message}
            {...register('availability')}
          >
            <option value="available">Available</option>
            <option value="away">Away (no new leads)</option>
          </SelectField>
        </div>
        <TextField
          label="Open-lead cap"
          inputMode="numeric"
          hint="Empty = the business default."
          error={errors.leadCap?.message}
          {...register('leadCap')}
        />
      </form>
    </Dialog>
  );
}

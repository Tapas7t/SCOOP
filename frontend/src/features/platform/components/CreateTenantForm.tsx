import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { BuildingIcon } from '../../../components/icons';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { SelectField } from '../../../components/ui/SelectField';
import { TextField } from '../../../components/ui/TextField';
import { toApiError } from '../../../lib/api/errors';
import { applyServerFieldErrors } from '../../../lib/forms';
import { INDUSTRIES, INDUSTRY_LABELS } from '../../auth/industries';
import { emailField } from '../../auth/schemas';
import { failureText } from '../invitations';
import { useCreateTenant } from '../queries';
import type { CreateTenantResult } from '../types';
import { TimezoneSelector } from './TimezoneSelector';
import { isValidIanaTimeZone } from './timezones';

const createTenantSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Use at least 2 characters')
    .max(120, 'Use at most 120 characters'),
  timezone: z
    .string()
    .trim()
    .refine(isValidIanaTimeZone, { error: 'Select a valid IANA time zone, e.g. Asia/Kolkata' }),
  adminName: z
    .string()
    .trim()
    .min(1, "Enter the admin's name")
    .max(100, 'Use at most 100 characters'),
  adminEmail: emailField,
  industry: z.enum(['real_estate', 'education', 'insurance', 'finance', 'other']),
});
type CreateTenantValues = z.input<typeof createTenantSchema>;

const FIELDS = ['name', 'timezone', 'adminName', 'adminEmail', 'industry'] as const;

/** The business exists, but the email service didn't confirm the invite. */
function undeliveredText({ tenant, admin, auditRecorded }: CreateTenantResult): string {
  // A backend older than this page doesn't send auditRecorded, and can't resend an invite yet.
  if (auditRecorded === undefined) {
    return `${tenant.name} was created successfully, but the invite email to ${admin.email} could not be confirmed. Don't add the business again. Resending invites will be available after the backend update.`;
  }
  const reason = admin.invitation?.failureReason;
  // After a timeout the email may still arrive, so don't call it unsent.
  const outcome = reason === 'timeout' ? 'could not be confirmed' : 'was not sent';
  return `${tenant.name} was created, but the invite to ${admin.email} ${outcome}. ${failureText(reason)} Don't add the business again: open its details to resend the invite.`;
}

export function CreateTenantForm({ onCreated }: { onCreated?: () => void }) {
  const createTenant = useCreateTenant();
  const [result, setResult] = useState<{ tone: 'success' | 'warning'; text: string } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    control,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateTenantValues>({
    resolver: zodResolver(createTenantSchema),
    defaultValues: {
      name: '',
      timezone: 'Asia/Kolkata',
      adminName: '',
      adminEmail: '',
      industry: 'other',
    },
  });

  const timezoneValue = useWatch({ control, name: 'timezone' });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    setResult(null);
    try {
      const created = await createTenant.mutateAsync({
        name: values.name.trim(),
        timezone: values.timezone.trim(),
        adminName: values.adminName.trim(),
        adminEmail: values.adminEmail.trim(),
        industry: values.industry,
      });
      const audit =
        created.auditRecorded === false ? ' The delivery could not be added to the audit log.' : '';
      setResult(
        created.inviteEmailSent
          ? {
              tone: audit ? 'warning' : 'success',
              text: `${created.tenant.name} created. Invite sent to ${created.admin.email}.${audit}`,
            }
          : {
              tone: 'warning',
              text: `${undeliveredText(created)}${audit}`,
            },
      );
      reset();
      onCreated?.();
    } catch (error) {
      const apiError = toApiError(error);
      // No answer, or a gateway gave up waiting for one (502-504).
      if (apiError.status === null || apiError.status > 500) {
        setFormError(
          'No answer from the server, so the business may have been created. Check the list before trying again.',
        );
        return;
      }
      // A repeat of a request that already worked: nothing was added twice.
      if (apiError.code === 'CONFLICT' && apiError.details?.existingTenantId !== undefined) {
        setFormError(apiError.message);
        return;
      }
      if (apiError.code === 'CONFLICT') {
        setError('adminEmail', { type: 'server', message: 'This email already has an account' });
        return;
      }
      if (!applyServerFieldErrors(apiError.fields, setError, FIELDS))
        setFormError(apiError.message);
    }
  });

  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
      <p className="text-sm text-gray-600">
        Provision a new workspace and send an email invitation to its first business admin.
      </p>
      {result && <Alert tone={result.tone}>{result.text}</Alert>}
      {formError && <Alert tone="error">{formError}</Alert>}
      <TextField label="Business name" error={errors.name?.message} {...register('name')} />
      <SelectField
        label="Industry"
        hint="Pre-fills lead sources, lost reasons, and the deal value label."
        error={errors.industry?.message}
        {...register('industry')}
      >
        {INDUSTRIES.map((value) => (
          <option key={value} value={value}>
            {INDUSTRY_LABELS[value]}
          </option>
        ))}
      </SelectField>

      <TimezoneSelector
        value={timezoneValue}
        onChange={(tz) => {
          setValue('timezone', tz, { shouldValidate: true, shouldDirty: true });
        }}
        error={errors.timezone?.message}
      />

      <TextField
        label="First admin name"
        error={errors.adminName?.message}
        {...register('adminName')}
      />
      <TextField
        label="First admin email"
        type="email"
        autoComplete="off"
        error={errors.adminEmail?.message}
        {...register('adminEmail')}
      />
      <div className="pt-2">
        <Button type="submit" loading={isSubmitting} className="w-full">
          <BuildingIcon className="size-4" />
          Create business
        </Button>
      </div>
    </form>
  );
}

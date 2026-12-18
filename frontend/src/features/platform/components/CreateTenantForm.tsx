import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { TextField } from '../../../components/ui/TextField';
import { SelectField } from '../../../components/ui/SelectField';
import { INDUSTRIES, INDUSTRY_LABELS } from '../../auth/industries';
import { toApiError } from '../../../lib/api/errors';
import { applyServerFieldErrors } from '../../../lib/forms';
import { emailField } from '../../auth/schemas';
import { useCreateTenant } from '../queries';
import { BuildingIcon } from '../../../components/icons';

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const createTenantSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Use at least 2 characters')
    .max(120, 'Use at most 120 characters'),
  timezone: z
    .string()
    .trim()
    .refine(isTimeZone, { error: 'Use an IANA time zone, e.g. Asia/Kolkata' }),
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

export function CreateTenantForm() {
  const createTenant = useCreateTenant();
  const [result, setResult] = useState<{ tone: 'success' | 'warning'; text: string } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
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
      setResult(
        created.inviteEmailSent
          ? {
              tone: 'success',
              text: `${created.tenant.name} created. Invite sent to ${created.admin.email}.`,
            }
          : {
              tone: 'warning',
              text: `${created.tenant.name} created, but the invite email to ${created.admin.email} could not be sent.`,
            },
      );
      reset();
    } catch (error) {
      const apiError = toApiError(error);
      if (apiError.code === 'CONFLICT') {
        setError('adminEmail', { type: 'server', message: 'This email already has an account' });
        return;
      }
      if (!applyServerFieldErrors(apiError.fields, setError, FIELDS))
        setFormError(apiError.message);
    }
  });

  return (
    <section
      aria-labelledby="create-tenant-heading"
      className="rounded-xl bg-white p-5 border border-gray-200 shadow-panel"
    >
      <h2 id="create-tenant-heading" className="text-base font-semibold">
        Add a business
      </h2>
      <p className="mt-1 text-sm text-gray-600">
        The first admin gets an email invite to set their password.
      </p>
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="mt-4 space-y-4">
        {result && <Alert tone={result.tone}>{result.text}</Alert>}
        {formError && <Alert tone="error">{formError}</Alert>}
        <TextField label="Business name" error={errors.name?.message} {...register('name')} />
        <SelectField
          label="Industry"
          hint="Sets up lead sources, lost reasons and the deal value name."
          error={errors.industry?.message}
          {...register('industry')}
        >
          {INDUSTRIES.map((value) => (
            <option key={value} value={value}>
              {INDUSTRY_LABELS[value]}
            </option>
          ))}
        </SelectField>
        <TextField
          label="Time zone"
          hint="IANA name, e.g. Asia/Kolkata"
          error={errors.timezone?.message}
          {...register('timezone')}
        />
        <TextField
          label="Admin name"
          autoComplete="off"
          error={errors.adminName?.message}
          {...register('adminName')}
        />
        <TextField
          label="Admin email"
          type="email"
          autoComplete="off"
          inputMode="email"
          error={errors.adminEmail?.message}
          {...register('adminEmail')}
        />
        <Button type="submit" fullWidth loading={isSubmitting}>
          <BuildingIcon className="size-4" />
          Create business and send invite
        </Button>
      </form>
    </section>
  );
}

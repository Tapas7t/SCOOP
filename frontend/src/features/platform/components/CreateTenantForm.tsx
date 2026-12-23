import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useState } from 'react';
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
import { COUNTRY_OPTIONS, currenciesOf, currencyLabel } from '../countries';
import { failureText } from '../invitations';
import { useCreateTenant } from '../queries';
import type { CreateTenantInput, CreateTenantResult } from '../types';
import { TimezoneSelector } from './TimezoneSelector';
import { isValidIanaTimeZone, timeZonesOf } from './timezones';

const createTenantSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Use at least 2 characters')
      .max(120, 'Use at most 120 characters'),
    country: z.string().refine((c) => currenciesOf(c).length > 0, { error: 'Select a country' }),
    currency: z.string(),
    timezone: z.string().trim().refine(isValidIanaTimeZone, { error: 'Select a time zone' }),
    adminName: z
      .string()
      .trim()
      .min(1, "Enter the admin's name")
      .max(100, 'Use at most 100 characters'),
    adminEmail: emailField,
    industry: z.enum(['real_estate', 'education', 'insurance', 'finance', 'other']),
  })
  .refine((v) => currenciesOf(v.country).includes(v.currency), {
    path: ['currency'],
    error: 'Select a currency used in this country',
  });
type CreateTenantValues = z.input<typeof createTenantSchema>;

const FIELDS = [
  'name',
  'industry',
  'country',
  'currency',
  'timezone',
  'adminName',
  'adminEmail',
] as const;

/** `saving`: sent to the server, no answer yet. */
export type FormProgress = 'untouched' | 'edited' | 'saving';

/** A backend older than this page ignores the two fields and uses its own defaults. */
function regionWarning({ tenant }: CreateTenantResult, sent: CreateTenantInput): string {
  return tenant.country === sent.country && tenant.currency === sent.currency
    ? ''
    : ` It was saved with country ${tenant.country} and currency ${tenant.currency}: its admin can correct this in Settings.`;
}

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

export function CreateTenantForm({
  onProgress,
}: {
  onProgress?: (progress: FormProgress) => void;
}) {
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
    formState: { errors, isDirty, isSubmitting, isSubmitted },
  } = useForm<CreateTenantValues>({
    resolver: zodResolver(createTenantSchema),
    defaultValues: {
      name: '',
      country: '',
      currency: '',
      timezone: '',
      adminName: '',
      adminEmail: '',
      industry: 'other',
    },
  });

  const [country, currency, timezoneValue] = useWatch({
    control,
    name: ['country', 'currency', 'timezone'],
  });
  const currencies = currenciesOf(country);
  /** Picked by hand: another country doesn't change it. */
  const [timezonePicked, setTimezonePicked] = useState(false);

  const progress = isSubmitting ? 'saving' : isDirty ? 'edited' : 'untouched';
  useEffect(() => {
    onProgress?.(progress);
  }, [onProgress, progress]);

  // The country decides which currencies are possible, and suggests the rest.
  const onCountryChange = (next: string) => {
    const options = { shouldDirty: true, shouldValidate: isSubmitted };
    setValue('currency', currenciesOf(next)[0] ?? '', options);
    if (!timezonePicked) {
      const zones = timeZonesOf(next);
      setValue('timezone', zones.length === 1 ? (zones[0] ?? '') : '', options);
    }
  };

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    setResult(null);
    try {
      const input: CreateTenantInput = {
        name: values.name.trim(),
        country: values.country,
        currency: values.currency,
        timezone: values.timezone.trim(),
        adminName: values.adminName.trim(),
        adminEmail: values.adminEmail.trim(),
        industry: values.industry,
      };
      const created = await createTenant.mutateAsync(input);
      const extra =
        (created.auditRecorded === false
          ? ' The delivery could not be added to the audit log.'
          : '') + regionWarning(created, input);
      setResult(
        created.inviteEmailSent
          ? {
              tone: extra ? 'warning' : 'success',
              text: `${created.tenant.name} created. Invite sent to ${created.admin.email}.${extra}`,
            }
          : {
              tone: 'warning',
              text: `${undeliveredText(created)}${extra}`,
            },
      );
      reset();
      setTimezonePicked(false);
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

      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Country"
          hint="Also used to read phone numbers without a +country code."
          error={errors.country?.message}
          {...register('country', {
            onChange: (e: { target: { value: string } }) => {
              onCountryChange(e.target.value);
            },
          })}
        >
          <option value="">Select a country</option>
          {COUNTRY_OPTIONS.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </SelectField>
        {/* Controlled: its options change with the country. */}
        <SelectField
          label="Currency"
          hint={
            currencies.length > 1 ? 'More than one is in use in this country.' : 'For deal values.'
          }
          error={errors.currency?.message}
          value={currency}
          onChange={(e) => {
            setValue('currency', e.target.value, { shouldDirty: true, shouldValidate: true });
          }}
        >
          {currencies.length === 0 && <option value="">Select a country first</option>}
          {currencies.map((code) => (
            <option key={code} value={code}>
              {currencyLabel(code)}
            </option>
          ))}
        </SelectField>
      </div>

      <TimezoneSelector
        value={timezoneValue}
        onChange={(tz) => {
          setTimezonePicked(true);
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

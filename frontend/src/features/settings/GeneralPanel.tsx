import { useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Panel } from '../../components/ui/Panel';
import { SelectField } from '../../components/ui/SelectField';
import { TextField } from '../../components/ui/TextField';
import { toApiError } from '../../lib/api/errors';
import { useAuth } from '../auth/authContext';
import { type BusinessSettings, useUpdateSettings } from './api';
import { countryOptions, currencyOptions, timeZoneOptions, utcOffset } from './options';
import { SaveIcon } from '../../components/icons';

type Fields = Pick<BusinessSettings, 'name' | 'timezone' | 'country' | 'currency'>;

/** SET-1: business name, time zone, default phone country, currency. */
export function GeneralPanel({ settings }: { settings: BusinessSettings }) {
  const update = useUpdateSettings();
  const { reloadUser } = useAuth();
  const initial: Fields = {
    name: settings.name,
    timezone: settings.timezone,
    country: settings.country,
    currency: settings.currency,
  };
  const [values, setValues] = useState<Fields>(initial);
  const [errors, setErrors] = useState<Partial<Record<keyof Fields, string>>>({});
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const changed = (Object.keys(initial) as (keyof Fields)[]).filter(
    (k) => values[k].trim() !== initial[k],
  );
  const set = (key: keyof Fields) => (value: string) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
    setMessage(null);
  };

  const save = async () => {
    if (values.name.trim().length < 2) {
      setErrors({ name: 'Use at least 2 characters' });
      return;
    }
    const body = Object.fromEntries(changed.map((k) => [k, values[k].trim()]));
    try {
      await update.mutateAsync(body);
      await reloadUser();
      setMessage({ tone: 'success', text: 'Business details saved.' });
    } catch (err) {
      const apiError = toApiError(err);
      const fieldErrors: Partial<Record<keyof Fields, string>> = {};
      for (const key of Object.keys(initial) as (keyof Fields)[]) {
        const first = apiError.fields?.[key]?.[0];
        if (first) fieldErrors[key] = first;
      }
      setErrors(fieldErrors);
      setMessage({ tone: 'error', text: apiError.message });
    }
  };

  return (
    <Panel
      title="Business details"
      description="Your business name appears in emails to your team. Dates, reports and reminders follow the time zone."
    >
      <form
        className="grid gap-4 sm:grid-cols-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <TextField
          label="Business name"
          className="sm:col-span-2"
          value={values.name}
          maxLength={120}
          error={errors.name}
          onChange={(e) => {
            set('name')(e.target.value);
          }}
        />
        <SelectField
          label="Time zone"
          value={values.timezone}
          error={errors.timezone}
          onChange={(e) => {
            set('timezone')(e.target.value);
          }}
        >
          {timeZoneOptions(settings.timezone).map((zone) => (
            <option key={zone} value={zone}>
              {zone.replaceAll('_', ' ')} ({utcOffset(zone)})
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Default phone country"
          hint="Used for numbers typed or imported without a +country code."
          value={values.country}
          error={errors.country}
          onChange={(e) => {
            set('country')(e.target.value);
          }}
        >
          {countryOptions().map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Currency"
          hint="For Won values. Existing amounts are not converted."
          value={values.currency}
          error={errors.currency}
          onChange={(e) => {
            set('currency')(e.target.value);
          }}
        >
          {currencyOptions().map((c) => (
            <option key={c.code} value={c.code}>
              {c.code} · {c.name}
            </option>
          ))}
        </SelectField>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" loading={update.isPending} disabled={changed.length === 0}>
            <SaveIcon className="size-4" />
            Save details
          </Button>
          {message && (
            <div className="flex-1">
              <Alert tone={message.tone}>{message.text}</Alert>
            </div>
          )}
        </div>
      </form>
    </Panel>
  );
}

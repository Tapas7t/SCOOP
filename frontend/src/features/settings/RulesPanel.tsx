import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Panel } from '../../components/ui/Panel';
import { Switch } from '../../components/ui/Switch';
import { TextField } from '../../components/ui/TextField';
import { toApiError } from '../../lib/api/errors';
import { applyServerFieldErrors } from '../../lib/forms';
import { type RuleSettings, useUpdateSettings } from './api';

// Monday first, the way a working week reads.
const DAYS = [
  { value: 1, short: 'Mon', long: 'Monday' },
  { value: 2, short: 'Tue', long: 'Tuesday' },
  { value: 3, short: 'Wed', long: 'Wednesday' },
  { value: 4, short: 'Thu', long: 'Thursday' },
  { value: 5, short: 'Fri', long: 'Friday' },
  { value: 6, short: 'Sat', long: 'Saturday' },
  { value: 0, short: 'Sun', long: 'Sunday' },
];

const whole = (min: number, max: number, what: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+$/, `Enter whole ${what}`)
    .refine(
      (v) => Number(v) >= min && Number(v) <= max,
      `Between ${String(min)} and ${String(max)}`,
    );

const schema = z
  .object({
    firstContactHours: whole(1, 72, 'hours'),
    staleDays: whole(1, 90, 'days'),
    autoReassign: z.boolean(),
    afterHours: whole(1, 72, 'hours'),
    days: z.array(z.number()).min(1, 'Pick at least one working day'),
    start: z.string().regex(/^\d{2}:\d{2}$/, 'Pick a time'),
    end: z.string().regex(/^\d{2}:\d{2}$/, 'Pick a time'),
  })
  .refine((v) => v.end > v.start, { path: ['end'], error: 'Must be after the start time' });
type FormValues = z.input<typeof schema>;

function toForm(rules: RuleSettings): FormValues {
  return {
    firstContactHours: String(rules.firstContactHours),
    staleDays: String(rules.staleDays),
    autoReassign: rules.autoReassign.enabled,
    afterHours: String(rules.autoReassign.afterHours),
    days: rules.workingHours.days,
    start: rules.workingHours.start,
    end: rules.workingHours.end,
  };
}

const SERVER_FIELDS: Record<string, keyof FormValues> = {
  'rules.firstContactHours': 'firstContactHours',
  'rules.staleDays': 'staleDays',
  'rules.autoReassign.afterHours': 'afterHours',
  'rules.workingHours.days': 'days',
  'rules.workingHours.start': 'start',
  'rules.workingHours.end': 'end',
};

/** SET-3: how fast leads must be contacted, when they go stale, and what happens then. */
export function RulesPanel({ rules, timezone }: { rules: RuleSettings; timezone: string }) {
  const update = useUpdateSettings();
  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: toForm(rules) });
  const { register, control, handleSubmit, formState, reset, setError } = form;
  const auto = useWatch({ control, name: 'autoReassign' });
  const [saved, setSaved] = useState(false);

  const save = handleSubmit(async (v) => {
    setSaved(false);
    try {
      const saved = await update.mutateAsync({
        rules: {
          firstContactHours: Number(v.firstContactHours),
          staleDays: Number(v.staleDays),
          autoReassign: { enabled: v.autoReassign, afterHours: Number(v.afterHours) },
          workingHours: { days: v.days, start: v.start, end: v.end },
        },
      });
      reset(toForm(saved.rules));
      setSaved(true);
    } catch (err) {
      const api = toApiError(err);
      const fields = Object.fromEntries(
        Object.entries(api.fields ?? {}).flatMap(([k, m]) => {
          const name = SERVER_FIELDS[k];
          return name ? [[name, m]] : [];
        }),
      );
      if (!applyServerFieldErrors(fields, setError, Object.values(SERVER_FIELDS))) {
        setError('root', { message: api.message });
      }
    }
  });

  return (
    <Panel title="Response-time rules">
      <form onSubmit={(e) => void save(e)} noValidate className="space-y-6">
        <p className="max-w-prose text-sm text-gray-600">
          Scoop checks every 5 minutes. A lead that breaks a rule gets an Overdue or Stale badge,
          and its agent and the admins get one alert. Activity on the lead clears the badge.
        </p>

        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="First contact within (working hours)"
            inputMode="numeric"
            hint="New leads not called or messaged in time are marked Overdue."
            error={formState.errors.firstContactHours?.message}
            {...register('firstContactHours')}
          />
          <TextField
            label="Stale after (days without activity)"
            inputMode="numeric"
            hint="Open leads with no calls, notes or status changes are marked Stale."
            error={formState.errors.staleDays?.message}
            {...register('staleDays')}
          />
        </div>

        <fieldset>
          <legend className="text-sm font-medium text-gray-700">Working hours</legend>
          <p className="text-xs text-gray-500">
            Only these hours count toward first contact. Times are in {timezone}.
          </p>
          <Controller
            control={control}
            name="days"
            render={({ field }) => (
              <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Working days">
                {DAYS.map((d) => {
                  const on = field.value.includes(d.value);
                  return (
                    <button
                      key={d.value}
                      type="button"
                      aria-pressed={on}
                      aria-label={d.long}
                      onClick={() => {
                        field.onChange(
                          on ? field.value.filter((x) => x !== d.value) : [...field.value, d.value],
                        );
                      }}
                      className={`min-h-10 min-w-12 rounded-lg border px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${
                        on
                          ? 'border-brand-600 bg-brand-600 text-white'
                          : 'border-gray-300 bg-white text-gray-600 hover:border-brand-300'
                      }`}
                    >
                      {d.short}
                    </button>
                  );
                })}
              </div>
            )}
          />
          {formState.errors.days && (
            <p className="mt-1 text-sm text-red-600">{formState.errors.days.message}</p>
          )}
          <div className="mt-3 grid max-w-sm grid-cols-2 gap-3">
            <TextField
              label="Opens"
              type="time"
              error={formState.errors.start?.message}
              {...register('start')}
            />
            <TextField
              label="Closes"
              type="time"
              error={formState.errors.end?.message}
              {...register('end')}
            />
          </div>
        </fieldset>

        <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p id="auto-reassign-label" className="text-sm font-semibold text-gray-900">
                Reassign untouched leads
              </p>
              <p className="text-sm text-gray-600">
                Moves an Overdue or Stale lead to the next available agent by round-robin.
              </p>
            </div>
            <Controller
              control={control}
              name="autoReassign"
              render={({ field }) => (
                <Switch
                  checked={field.value}
                  onChange={field.onChange}
                  labelledBy="auto-reassign-label"
                />
              )}
            />
          </div>
          {auto && (
            <TextField
              label="After a further (working hours)"
              inputMode="numeric"
              hint="Counted from when the badge appeared."
              className="mt-3 max-w-xs"
              error={formState.errors.afterHours?.message}
              {...register('afterHours')}
            />
          )}
        </div>

        {formState.errors.root && <Alert tone="error">{formState.errors.root.message}</Alert>}
        <div className="flex items-center gap-3">
          <Button type="submit" loading={formState.isSubmitting} disabled={!formState.isDirty}>
            Save rules
          </Button>
          {saved && !formState.isDirty && (
            <p role="status" className="text-sm text-emerald-700">
              Rules saved.
            </p>
          )}
        </div>
      </form>
    </Panel>
  );
}

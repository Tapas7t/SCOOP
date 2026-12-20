// Who may create a business on their own (PRD AUTH-10): approval (default), open or closed.
import { useState } from 'react';
import { Alert } from '../../../components/ui/Alert';
import { Spinner } from '../../../components/ui/Spinner';
import { toApiError } from '../../../lib/api/errors';
import { usePlatformSettings, useUpdateSignupMode } from '../queries';
import type { SignupMode } from '../types';

const MODES: { value: SignupMode; label: string; detail: string }[] = [
  {
    value: 'approval',
    label: 'Approval needed',
    detail: 'Owners verify email, then wait in your approval queue before accessing Scoop.',
  },
  {
    value: 'open',
    label: 'Open',
    detail: 'Workspaces activate automatically as soon as the owner confirms their email.',
  },
  {
    value: 'closed',
    label: 'Closed',
    detail: 'Public sign-ups are disabled. Only you can provision new businesses here.',
  },
];

export function SignupModeCard() {
  const settings = usePlatformSettings();
  const update = useUpdateSignupMode();
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const current = update.isPending ? update.variables : settings.data?.signupMode;
  const error = settings.error ?? update.error;

  return (
    <section
      aria-labelledby="signup-mode-heading"
      className="rounded-xl border border-gray-200 bg-white p-5 shadow-panel"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="signup-mode-heading" className="text-base font-semibold text-gray-900">
          Business sign-ups
        </h2>
        {(settings.isPending || update.isPending) && <Spinner className="size-4 text-brand-600" />}
      </div>
      <p className="mt-1 text-sm text-gray-600">
        Controls how new businesses join from the public sign-up page.
      </p>
      {savedNotice && (
        <div className="mt-3">
          <Alert tone="success">{savedNotice}</Alert>
        </div>
      )}
      {error && (
        <div className="mt-3">
          <Alert tone="error">{toApiError(error).message}</Alert>
        </div>
      )}
      <fieldset className="mt-4 space-y-2" disabled={settings.isPending || update.isPending}>
        <legend className="sr-only">Sign-up mode</legend>
        {MODES.map((mode) => {
          const checked = current === mode.value;
          return (
            <label
              key={mode.value}
              className={`flex cursor-pointer gap-3 rounded-lg border p-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-500 ${
                checked ? 'border-brand-600 bg-brand-50' : 'border-gray-200 hover:bg-gray-50'
              }`}
            >
              <input
                type="radio"
                name="signup-mode"
                value={mode.value}
                checked={checked}
                onChange={() => {
                  setSavedNotice(null);
                  update.mutate(mode.value, {
                    onSuccess: () => {
                      setSavedNotice(`Sign-up mode updated to "${mode.label}".`);
                    },
                  });
                }}
                className="mt-0.5 size-4 accent-brand-600"
              />
              <span>
                <span className="block text-sm font-semibold text-gray-900">{mode.label}</span>
                <span className="block text-xs leading-relaxed text-gray-600">{mode.detail}</span>
              </span>
            </label>
          );
        })}
      </fieldset>
    </section>
  );
}

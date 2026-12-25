// Fields for setting a password: a live checklist of the rules, and feedback on whether the
// confirmation matches. `typed` is the current value, only compared here, never stored or logged.
import { useId } from 'react';
import { CheckCircleIcon } from '../../components/icons';
import { PasswordField, type PasswordFieldProps } from '../../components/ui/PasswordField';
import { PASSWORD_RULES } from './passwordPolicy';

type FieldProps = Omit<PasswordFieldProps, 'aria-describedby' | 'autoComplete'>;

export function NewPasswordField({ typed, ...rest }: FieldProps & { typed: string }) {
  const listId = useId();
  const met = PASSWORD_RULES.filter((rule) => rule.test(typed)).length;
  return (
    <div>
      <PasswordField autoComplete="new-password" aria-describedby={listId} {...rest} />
      <ul
        id={listId}
        aria-label="Password requirements"
        className="mt-2 grid gap-x-4 gap-y-1 text-xs min-[420px]:grid-cols-2"
      >
        {PASSWORD_RULES.map((rule) => {
          const ok = rule.test(typed);
          return (
            <li
              key={rule.id}
              data-met={ok}
              className={`flex items-center gap-1.5 ${ok ? 'font-medium text-emerald-700' : 'text-gray-500'}`}
            >
              {ok ? (
                <CheckCircleIcon className="size-3.5 shrink-0" />
              ) : (
                <span
                  aria-hidden="true"
                  className="m-px size-3 shrink-0 rounded-full border border-gray-400"
                />
              )}
              {rule.label}
              <span className="sr-only">{ok ? ' (done)' : ' (still needed)'}</span>
            </li>
          );
        })}
      </ul>
      <p aria-live="polite" className="sr-only">
        {typed !== '' &&
          `${String(met)} of ${String(PASSWORD_RULES.length)} password requirements met`}
      </p>
    </div>
  );
}

export function ConfirmPasswordField({
  password,
  typed,
  error,
  ...rest
}: FieldProps & { password: string; typed: string }) {
  const statusId = useId();
  const matches = typed !== '' && typed === password;
  const differs = typed !== '' && password !== '' && typed !== password;
  // What the two fields say now wins over an error from an earlier check.
  const shownError = matches ? undefined : differs ? "Passwords don't match" : error;
  return (
    <div>
      <PasswordField
        autoComplete="new-password"
        aria-describedby={statusId}
        error={shownError}
        {...rest}
      />
      <p id={statusId} aria-live="polite" className="text-xs">
        {matches && (
          <span className="mt-1 flex items-center gap-1.5 font-medium text-emerald-700">
            <CheckCircleIcon className="size-3.5 shrink-0" />
            Passwords match
          </span>
        )}
      </p>
    </div>
  );
}

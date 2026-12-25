import { type InputHTMLAttributes, useId, useState } from 'react';
import { EyeIcon, EyeOffIcon } from '../icons';

export interface PasswordFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: string;
  error?: string | undefined;
  hint?: string;
}

/** Password input with a button that shows or hides what was typed. */
export function PasswordField({
  label,
  error,
  hint,
  id,
  className = '',
  'aria-describedby': extraDescription,
  ...rest
}: PasswordFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const [visible, setVisible] = useState(false);
  const describedBy = [
    error ? `${inputId}-error` : null,
    hint && !error ? `${inputId}-hint` : null,
    extraDescription,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={className}>
      <label htmlFor={inputId} className="block text-sm font-medium text-gray-700">
        {label}
      </label>
      <div className="relative mt-1">
        <input
          id={inputId}
          type={visible ? 'text' : 'password'}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          className={`block min-h-10 max-md:min-h-11 w-full rounded-lg border bg-white py-0 pr-11 pl-3 text-base text-gray-900 placeholder:text-gray-400 focus:outline-2 focus:outline-offset-0 sm:text-sm ${
            error
              ? 'border-red-400 focus:outline-red-500'
              : 'border-gray-300 focus:border-brand-500 focus:outline-brand-500'
          }`}
          {...rest}
        />
        <button
          type="button"
          // Keeps the cursor in the field: leaving it mid-word would show an error too early.
          onMouseDown={(event) => {
            event.preventDefault();
          }}
          onClick={() => {
            setVisible((v) => !v);
          }}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-gray-500 hover:text-gray-800 focus-visible:outline-2 focus-visible:outline-brand-500"
        >
          {visible ? <EyeOffIcon className="size-4.5" /> : <EyeIcon className="size-4.5" />}
        </button>
      </div>
      {hint && !error && (
        <p id={`${inputId}-hint`} className="mt-1 text-xs text-gray-500">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${inputId}-error`} className="mt-1 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

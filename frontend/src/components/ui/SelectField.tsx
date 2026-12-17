import { type SelectHTMLAttributes, useId } from 'react';

export interface SelectFieldProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  error?: string | undefined;
  hideLabel?: boolean;
}

export function SelectField({
  label,
  error,
  hideLabel = false,
  id,
  className = '',
  children,
  ...rest
}: SelectFieldProps) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  return (
    <div className={className}>
      <label
        htmlFor={selectId}
        className={hideLabel ? 'sr-only' : 'block text-sm font-medium text-slate-700'}
      >
        {label}
      </label>
      <select
        id={selectId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${selectId}-error` : undefined}
        className={`${hideLabel ? '' : 'mt-1'} block min-h-10 w-full rounded-lg border bg-white px-3 text-base text-slate-900 shadow-xs focus:outline-2 focus:outline-offset-0 sm:text-sm ${
          error
            ? 'border-red-400 focus:outline-red-500'
            : 'border-slate-300 focus:outline-brand-500'
        }`}
        {...rest}
      >
        {children}
      </select>
      {error && (
        <p id={`${selectId}-error`} className="mt-1 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

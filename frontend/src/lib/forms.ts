// Maps an API VALIDATION_ERROR ({ fields: { name: [messages] } }) onto React Hook Form fields.
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import type { FieldErrors } from './api/types';

/** Sets server field errors on matching form fields; returns true if any were applied. */
export function applyServerFieldErrors<T extends FieldValues>(
  fields: FieldErrors | undefined,
  setError: UseFormSetError<T>,
  formFields: readonly Path<T>[],
): boolean {
  if (fields === undefined) return false;
  let applied = false;
  for (const name of formFields) {
    const message = fields[name]?.[0];
    if (message !== undefined) {
      setError(name, { type: 'server', message }, { shouldFocus: !applied });
      applied = true;
    }
  }
  return applied;
}

import type { ReactNode } from 'react';
import { toApiError } from '../../lib/api/errors';
import { Button } from './Button';

export function EmptyState({
  title,
  children,
  action,
  icon,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      {icon && (
        <span className="mb-3 grid size-11 place-items-center rounded-full bg-brand-50 text-brand-600">
          {icon}
        </span>
      )}
      <p className="text-base font-semibold text-gray-900">{title}</p>
      {children && <div className="mt-1 max-w-sm text-sm text-gray-600">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** A failed load, with what went wrong and a way to try again. */
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center px-6 py-10 text-center">
      <p className="text-base font-semibold text-gray-900">This didn't load</p>
      <p className="mt-1 max-w-sm text-sm text-gray-600">{toApiError(error).message}</p>
      {onRetry && (
        <Button variant="secondary" className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

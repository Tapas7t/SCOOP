import { createContext, useContext } from 'react';

export interface ToastInput {
  title: string;
  body?: string | null;
  href?: string;
  tone?: 'info' | 'warning';
}

export const ToastContext = createContext<(toast: ToastInput) => void>(() => undefined);

/** Shows a toast (a no-op outside ToastProvider, e.g. in tests). */
export function useToast() {
  return useContext(ToastContext);
}

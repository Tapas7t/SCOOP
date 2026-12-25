// Small, transient messages (live events: a new lead, a follow-up due). Announced politely to
// screen readers; each closes by itself after a few seconds or with its close button.
import { CloseIcon } from '../icons';
import { type ReactNode, useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ToastContext, type ToastInput } from './toastContext';

interface Toast extends ToastInput {
  id: number;
}

const SHOW_MS = 6_000;
const MAX_VISIBLE = 3;
let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismiss = useCallback((id: number) => {
    setToasts((all) => all.filter((t) => t.id !== id));
  }, []);

  const show = useCallback(
    (input: ToastInput) => {
      const id = nextId++;
      setToasts((all) => [...all, { ...input, id }].slice(-MAX_VISIBLE));
      setTimeout(() => {
        dismiss(id);
      }, SHOW_MS);
    },
    [dismiss],
  );

  const value = useMemo(() => show, [show]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-label="Alerts"
        role="region"
        className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4 md:inset-x-auto md:right-6 md:bottom-6 md:items-end"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl border bg-white p-3 pl-4 shadow-lg motion-safe:animate-toast-in ${
              toast.tone === 'warning'
                ? 'border-l-4 border-amber-200 border-l-amber-500'
                : 'border-l-4 border-gray-200 border-l-brand-600'
            }`}
          >
            <div className="min-w-0 flex-1">
              {toast.href ? (
                <Link
                  to={toast.href}
                  onClick={() => {
                    dismiss(toast.id);
                  }}
                  className="text-sm font-semibold text-gray-900 hover:text-brand-700 hover:underline"
                >
                  {toast.title}
                </Link>
              ) : (
                <p className="text-sm font-semibold text-gray-900">{toast.title}</p>
              )}
              {toast.body && <p className="mt-0.5 text-sm text-gray-600">{toast.body}</p>}
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={() => {
                dismiss(toast.id);
              }}
              className="grid size-8 max-md:size-11 shrink-0 place-items-center rounded-full text-gray-500 hover:bg-gray-100 hover:text-gray-800"
            >
              <CloseIcon className="size-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

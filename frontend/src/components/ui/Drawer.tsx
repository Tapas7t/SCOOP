import { type ReactNode, useId, useRef } from 'react';
import { CloseIcon } from '../icons';
import { useModal } from './useModal';

/** Right-side panel over the page (full width on phones). */
export function Drawer({
  open,
  title,
  label,
  onClose,
  children,
  headerExtra,
  closeOnDismiss = true,
}: {
  open: boolean;
  /** Visible heading; `label` names the drawer while the title is still loading. */
  title?: ReactNode;
  label: string;
  onClose: () => void;
  children: ReactNode;
  headerExtra?: ReactNode;
  /** false: Escape and the backdrop do nothing, only the close button does (forms). */
  closeOnDismiss?: boolean;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const onDismiss = () => {
    if (closeOnDismiss) onClose();
  };
  useModal(open, panelRef, onDismiss);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div
        aria-hidden="true"
        className="absolute inset-0 animate-fade-in bg-gray-950/30"
        onClick={onDismiss}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title ? undefined : label}
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        className="relative flex h-full w-full animate-drawer-in flex-col bg-gray-50 shadow-overlay sm:max-w-xl"
      >
        <div className="flex items-start gap-3 border-b border-gray-200 bg-white px-4 py-3 md:px-5">
          <div id={titleId} className="min-w-0 flex-1">
            {title}
          </div>
          {headerExtra}
          <button
            type="button"
            data-dialog-close
            onClick={onClose}
            aria-label={`Close ${label.toLowerCase()}`}
            className="-mr-1 rounded-lg p-1.5 max-md:-my-1.5 max-md:-mr-2.5 max-md:p-3 text-gray-500 hover:bg-gray-100 hover:text-gray-900"
          >
            <CloseIcon />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4 md:p-5">{children}</div>
      </div>
    </div>
  );
}

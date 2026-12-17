import { useState } from 'react';
import { LogoutIcon } from '../components/icons';
import { ConfirmDialog } from '../components/ui/Dialog';
import { Tooltip } from '../components/ui/Tooltip';

/** Log out, after a confirm ("Log out of Scoop?"). Shared by every layout. */
export function LogoutButton({
  onLogout,
  compact = false,
  className = '',
}: {
  onLogout: () => Promise<void> | void;
  /** Icon only, with a tooltip (collapsed sidebar). */
  compact?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Tooltip label="Log out" show={compact}>
        <button
          type="button"
          aria-label={compact ? 'Log out' : undefined}
          onClick={() => {
            setOpen(true);
          }}
          className={`flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900 ${className}`}
        >
          <LogoutIcon />
          {!compact && 'Log out'}
        </button>
      </Tooltip>
      <ConfirmDialog
        open={open}
        title="Log out of Scoop?"
        description="You'll need your email and password to log back in."
        confirmLabel="Log out"
        loading={busy}
        onClose={() => {
          setOpen(false);
        }}
        onConfirm={() => {
          setBusy(true);
          void Promise.resolve(onLogout()).finally(() => {
            setBusy(false);
            setOpen(false);
          });
        }}
      />
    </>
  );
}

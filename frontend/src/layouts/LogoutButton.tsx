import { useState } from 'react';
import { LogoutIcon } from '../components/icons';
import { ConfirmDialog } from '../components/ui/Dialog';

/** Red, so leaving Scoop never looks like an ordinary menu item. */
export const LOGOUT_CLASSES =
  'flex min-h-10 max-md:min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm font-semibold text-status-lost-text transition-colors duration-150 hover:bg-status-lost-soft focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-status-lost';

/** The "Log out of Scoop?" confirm. Kept apart from its button so a menu can close under it. */
export function LogoutDialog({
  open,
  onClose,
  onLogout,
}: {
  open: boolean;
  onClose: () => void;
  onLogout: () => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <ConfirmDialog
      open={open}
      title="Log out of Scoop?"
      description="You'll need your email and password to log back in."
      confirmLabel="Log out"
      tone="danger"
      loading={busy}
      onClose={onClose}
      onConfirm={() => {
        setBusy(true);
        void Promise.resolve(onLogout()).finally(() => {
          setBusy(false);
          onClose();
        });
      }}
    />
  );
}

/** Log out, after a confirm. Used on the profile page; the layouts use the account menu. */
export function LogoutButton({
  onLogout,
  className = '',
}: {
  onLogout: () => Promise<void> | void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
        className={`${LOGOUT_CLASSES} ${className}`}
      >
        <LogoutIcon />
        Log out
      </button>
      <LogoutDialog
        open={open}
        onLogout={onLogout}
        onClose={() => {
          setOpen(false);
        }}
      />
    </>
  );
}

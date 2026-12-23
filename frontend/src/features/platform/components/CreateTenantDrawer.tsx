import { useState } from 'react';
import { ConfirmDialog } from '../../../components/ui/Dialog';
import { Drawer } from '../../../components/ui/Drawer';
import { CreateTenantForm, type FormProgress } from './CreateTenantForm';

/**
 * The Add Business form. Only the close button closes it, never Escape or a click outside: it
 * asks first when something was typed, and waits while the business is being created.
 */
export function CreateTenantDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [progress, setProgress] = useState<FormProgress>('untouched');
  const [confirming, setConfirming] = useState(false);

  const close = () => {
    setConfirming(false);
    setProgress('untouched');
    onClose();
  };

  return (
    <>
      <Drawer
        open={open}
        closeOnDismiss={false}
        onClose={() => {
          if (progress === 'untouched') close();
          else if (progress === 'edited') setConfirming(true);
        }}
        label="Add a business"
        title={<h2 className="text-base font-semibold text-gray-900">Add a business</h2>}
      >
        <CreateTenantForm onProgress={setProgress} />
      </Drawer>
      <ConfirmDialog
        open={open && confirming}
        title="Discard this business?"
        description="What you entered will be lost."
        confirmLabel="Discard"
        tone="danger"
        onConfirm={close}
        onClose={() => {
          setConfirming(false);
        }}
      />
    </>
  );
}

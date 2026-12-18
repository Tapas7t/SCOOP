import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Panel } from '../../components/ui/Panel';
import { TextField } from '../../components/ui/TextField';
import { toApiError } from '../../lib/api/errors';
import { useAuth } from '../auth/authContext';
import { useDeleteBusiness } from './api';
import { TrashIcon } from '../../components/icons';

/** SET-4: delete the business. The admin types its name; data is purged 30 days later. */
export function DangerZone({ businessName }: { businessName: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Panel
      title="Delete this business"
      description="Everyone is signed out at once and nobody can sign in again. All leads, team members and history are permanently erased 30 days later."
      className="ring-1 ring-red-200"
    >
      <Button
        variant="danger"
        onClick={() => {
          setOpen(true);
        }}
      >
        <TrashIcon className="size-4" />
        Delete business
      </Button>
      {open && (
        <DeleteDialog
          businessName={businessName}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </Panel>
  );
}

function DeleteDialog({ businessName, onClose }: { businessName: string; onClose: () => void }) {
  const remove = useDeleteBusiness();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const matches = typed.trim().toLowerCase() === businessName.trim().toLowerCase();

  const submit = async () => {
    setError(null);
    try {
      await remove.mutateAsync(typed);
      await logout();
      void navigate('/login', { replace: true });
    } catch (err) {
      const apiError = toApiError(err);
      setError(apiError.fields?.confirmName?.[0] ?? apiError.message);
    }
  };

  return (
    <Dialog
      open
      role="alertdialog"
      onClose={onClose}
      title={`Delete ${businessName}?`}
      description="You can't undo this from the app. Contact support within 30 days if it was a mistake."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={!matches}
            loading={remove.isPending}
            onClick={() => void submit()}
          >
            <TrashIcon className="size-4" />
            Delete business
          </Button>
        </>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (matches) void submit();
        }}
      >
        {error && <Alert tone="error">{error}</Alert>}
        <TextField
          label={`Type ${businessName} to confirm`}
          value={typed}
          autoComplete="off"
          onChange={(e) => {
            setTyped(e.target.value);
          }}
        />
      </form>
    </Dialog>
  );
}

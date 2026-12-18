import { useState } from 'react';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { Dialog } from '../../../components/ui/Dialog';
import { SelectField } from '../../../components/ui/SelectField';
import { TextAreaField } from '../../../components/ui/TextAreaField';
import { TextField } from '../../../components/ui/TextField';
import { toApiError } from '../../../lib/api/errors';
import { parseMoneyToPaise } from '../../../lib/format';
import { useAuth } from '../../auth/authContext';
import { useDealValue } from '../../auth/useDealValue';
import { useChangeStatus } from '../api';

/**
 * WORK-6: Won needs the business's amount (SET-6: named by it, or not asked at all when off),
 * Lost needs a reason from the business's list.
 */
export function CloseLeadDialog({
  leadId,
  outcome,
  onClose,
}: {
  leadId: string;
  outcome: 'won' | 'lost' | null;
  onClose: () => void;
}) {
  const { state } = useAuth();
  const tenant = state.status === 'authenticated' ? state.user.tenant : null;
  const reasons = tenant?.lostReasons ?? [];
  const dealValue = useDealValue();
  const askAmount = outcome === 'won' && dealValue.enabled;
  const change = useChangeStatus();
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setReason('');
    setAmount('');
    setNote('');
    setError(null);
    onClose();
  };

  const save = async () => {
    if (outcome === null) return;
    setError(null);
    let wonValue: number | undefined;
    if (askAmount) {
      const paise = parseMoneyToPaise(amount);
      if (paise === null) {
        setError(`Enter the ${dealValue.label.toLowerCase()}, e.g. 25000 or 25000.50.`);
        return;
      }
      wonValue = paise;
    } else if (outcome === 'lost' && reason === '') {
      setError('Choose why the lead was lost.');
      return;
    }
    try {
      await change.mutateAsync({
        id: leadId,
        status: outcome,
        ...(outcome === 'lost'
          ? { lostReason: reason }
          : wonValue === undefined
            ? {}
            : { wonValue }),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      close();
    } catch (err) {
      setError(toApiError(err).message);
    }
  };

  return (
    <Dialog
      open={outcome !== null}
      onClose={close}
      title={outcome === 'won' ? 'Mark as won' : 'Mark as lost'}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button
            variant={outcome === 'lost' ? 'danger' : 'primary'}
            loading={change.isPending}
            onClick={() => void save()}
          >
            {outcome === 'won' ? 'Mark won' : 'Mark lost'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        {outcome === 'won' ? (
          askAmount && (
            <TextField
              label={`${dealValue.label} (${tenant?.currency ?? 'INR'})`}
              inputMode="decimal"
              placeholder="25000"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
              }}
            />
          )
        ) : (
          <SelectField
            label="Lost reason"
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
            }}
          >
            <option value="">Choose a reason…</option>
            {reasons.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </SelectField>
        )}
        <TextAreaField
          label="Note (optional)"
          maxLength={2000}
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
          }}
        />
      </div>
    </Dialog>
  );
}

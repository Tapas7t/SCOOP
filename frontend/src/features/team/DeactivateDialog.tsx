import { useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { SelectField } from '../../components/ui/SelectField';
import { toApiError } from '../../lib/api/errors';
import { useActiveAgents, useDeactivateMember } from './api';
import type { TeamMember } from './types';

/** TEAM-2: where do the member's open leads go? */
export function DeactivateDialog({ member, onClose }: { member: TeamMember; onClose: () => void }) {
  const deactivate = useDeactivateMember();
  const agents = useActiveAgents();
  const [choice, setChoice] = useState<'redistribute' | 'agent'>('redistribute');
  const [agentId, setAgentId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const others = (agents.data ?? []).filter((a) => a.id !== member.id);
  const hasLeads = member.openLeads > 0;

  const submit = async () => {
    setError(null);
    if (choice === 'agent' && agentId === '') {
      setError('Choose the agent who takes over the leads.');
      return;
    }
    try {
      await deactivate.mutateAsync({
        id: member.id,
        handover: choice === 'agent' ? agentId : 'redistribute',
      });
      onClose();
    } catch (err) {
      const apiError = toApiError(err);
      setError(apiError.fields?.handover?.[0] ?? apiError.message);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Deactivate ${member.name}?`}
      description="They are signed out at once and can no longer log in."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" loading={deactivate.isPending} onClick={() => void submit()}>
            Deactivate
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        <p className="text-sm text-slate-700">
          {hasLeads
            ? `${member.name} has ${String(member.openLeads)} open lead${member.openLeads === 1 ? '' : 's'}. Where should they go?`
            : `${member.name} has no open leads.`}
        </p>
        {hasLeads && (
          <fieldset className="space-y-3">
            <legend className="sr-only">Lead handover</legend>
            <label className="flex gap-3 rounded-lg p-3 ring-1 ring-slate-200 has-checked:ring-brand-500">
              <input
                type="radio"
                name="handover"
                className="mt-1"
                checked={choice === 'redistribute'}
                onChange={() => {
                  setChoice('redistribute');
                }}
              />
              <span>
                <span className="block text-sm font-medium">Share them round-robin</span>
                <span className="block text-sm text-slate-600">
                  Spread across available agents under their cap. Any nobody can take stay
                  unassigned, flagged “Needs assignment”, and admins are notified.
                </span>
              </span>
            </label>
            <label className="flex gap-3 rounded-lg p-3 ring-1 ring-slate-200 has-checked:ring-brand-500">
              <input
                type="radio"
                name="handover"
                className="mt-1"
                checked={choice === 'agent'}
                onChange={() => {
                  setChoice('agent');
                }}
              />
              <span className="flex-1">
                <span className="block text-sm font-medium">Give them to one agent</span>
                {choice === 'agent' && (
                  <SelectField
                    label="Agent"
                    hideLabel
                    className="mt-2"
                    value={agentId}
                    onChange={(e) => {
                      setAgentId(e.target.value);
                    }}
                  >
                    <option value="">Choose an agent…</option>
                    {others.map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {agent.name} ({agent.openLeads} open)
                      </option>
                    ))}
                  </SelectField>
                )}
              </span>
            </label>
          </fieldset>
        )}
      </div>
    </Dialog>
  );
}

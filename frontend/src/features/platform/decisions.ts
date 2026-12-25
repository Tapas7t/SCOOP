// Approving and rejecting signed-up businesses (PRD AUTH-10), shared by the approval queue, the
// business list and the details drawer.
//
// Call the hook in a component that outlives the decided row: the row leaves the queue as soon
// as it is decided, and a message or dialog kept inside it would vanish with it.
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, useSyncExternalStore } from 'react';
import { toApiError } from '../../lib/api/errors';
import { approveTenant, rejectTenant } from './api';
import { applyDecision, tenantsKey } from './queries';
import type { TenantListItem } from './types';

export type DecisionInput =
  | { tenant: TenantListItem; decision: 'approve' }
  | { tenant: TenantListItem; decision: 'reject'; reason: string };

export interface DecisionOutcome {
  tone: 'success' | 'error';
  text: string;
  /** False when trying again can't help: someone else decided, or the business is gone. */
  canRetry: boolean;
}

// The queue, the business list and the drawer each show their own result. A newer decision made in
// any of them hides the older ones, so "X is rejected" can't stay on screen after X is approved.
let latestDecision = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const startDecision = () => {
  latestDecision += 1;
  for (const listener of listeners) listener();
};

/** The last result to show here, until a newer decision is made anywhere on the page. */
export function useDecisionNotice() {
  const latest = useSyncExternalStore(subscribe, () => latestDecision);
  const [shown, setShown] = useState<{ outcome: DecisionOutcome; decision: number } | null>(null);
  const setNotice = (outcome: DecisionOutcome | null) => {
    setShown(outcome && { outcome, decision: latestDecision });
  };
  return [shown?.decision === latest ? shown.outcome : null, setNotice] as const;
}

export function useTenantDecision() {
  const queryClient = useQueryClient();
  const busy = useRef(false);
  const [deciding, setDeciding] = useState<DecisionInput | null>(null);

  /** Resolves to null, sending nothing, while another decision is still running. */
  const decide = async (input: DecisionInput): Promise<DecisionOutcome | null> => {
    // A ref, not the state: a double click arrives before the disabled button is drawn.
    if (busy.current) return null;
    busy.current = true;
    startDecision();
    setDeciding(input);
    const { tenant } = input;
    try {
      const result =
        input.decision === 'approve'
          ? await approveTenant(tenant.id, tenant.status)
          : await rejectTenant(tenant.id, input.reason);
      await applyDecision(queryClient, tenant, result.tenant);
      return {
        tone: 'success',
        text: `${tenant.name} is ${input.decision === 'approve' ? 'approved' : 'rejected'}. ${
          result.emailSent
            ? 'The owner has been emailed.'
            : 'The email to the owner could not be sent.'
        }`,
        canRetry: false,
      };
    } catch (error) {
      const { status, message } = toApiError(error);
      // No answer, or a gateway gave up waiting for one (502-504).
      if (status === null || status > 500) {
        return {
          tone: 'error',
          text: `No answer from the server, so ${tenant.name} may have been ${input.decision === 'approve' ? 'approved' : 'rejected'}. Check its status before trying again.`,
          canRetry: true,
        };
      }
      return {
        tone: 'error',
        text: `${tenant.name}: ${message}`,
        canRetry: status !== 409 && status !== 404,
      };
    } finally {
      busy.current = false;
      setDeciding(null);
      // After a failure too: someone else may have decided. Not awaited, so the result shows now.
      void queryClient.invalidateQueries({ queryKey: tenantsKey });
    }
  };

  return { decide, deciding };
}

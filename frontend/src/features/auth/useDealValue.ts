// SET-6: whether this business records an amount on Won leads, and what it calls it.
import { useAuth } from './authContext';
import { type DealValueSettings, dealValueOf } from './types';

export function useDealValue(): DealValueSettings {
  const { state } = useAuth();
  return dealValueOf(state.status === 'authenticated' ? state.user.tenant : undefined);
}

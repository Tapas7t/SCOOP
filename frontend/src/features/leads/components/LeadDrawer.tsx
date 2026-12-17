import { useSearchParams } from 'react-router';
import { Drawer } from '../../../components/ui/Drawer';
import { ErrorState } from '../../../components/ui/EmptyState';
import { SkeletonBlock } from '../../../components/ui/Skeleton';
import { toApiError } from '../../../lib/api/errors';
import { useAuth } from '../../auth/authContext';
import { useLead } from '../api';
import { withLead } from '../urlFilters';
import { LeadDetail, LeadTitle } from './LeadDetail';

function DrawerBody({ id, onClose }: { id: string; onClose: () => void }) {
  const { state } = useAuth();
  const [params] = useSearchParams();
  const currency = state.status === 'authenticated' ? state.user.tenant.currency : 'INR';
  const lead = useLead(id);
  const title = lead.data ? <LeadTitle lead={lead.data} currency={currency} as="h2" /> : undefined;
  return (
    <Drawer open label="Lead details" title={title} onClose={onClose}>
      {lead.isPending ? (
        <SkeletonBlock label="Loading lead" rows={6} />
      ) : lead.isError ? (
        toApiError(lead.error).status === 404 ? (
          <p role="alert" className="py-10 text-center text-sm text-gray-600">
            This lead doesn't exist any more. It may have been deleted.
          </p>
        ) : (
          <ErrorState error={lead.error} onRetry={() => void lead.refetch()} />
        )
      ) : (
        <LeadDetail
          lead={lead.data}
          isAdmin
          currency={currency}
          leadHref={(leadId) => withLead(params, leadId)}
          onDeleted={onClose}
        />
      )}
    </Drawer>
  );
}

/**
 * Admin lead drawer, driven by ?lead=<id> so it can be deep-linked and the Back button
 * closes it. Render it on any page that lists leads.
 */
export function LeadDrawer() {
  const [params, setParams] = useSearchParams();
  const id = params.get('lead');
  if (!id) return null;
  return (
    <DrawerBody
      key={id}
      id={id}
      onClose={() => {
        setParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.delete('lead');
            return next;
          },
          { replace: true },
        );
      }}
    />
  );
}

import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeftIcon } from '../../../components/icons';
import { ErrorState } from '../../../components/ui/EmptyState';
import { Panel } from '../../../components/ui/Panel';
import { SkeletonBlock } from '../../../components/ui/Skeleton';
import { toApiError } from '../../../lib/api/errors';
import { useAuth } from '../../auth/authContext';
import { useLead } from '../api';
import { LeadDetail, LeadTitle } from '../components/LeadDetail';

/** Lead detail page (agents: /agent/leads/:id). Admins see the same detail in a drawer. */
export function LeadDetailPage({
  listPath,
  detailBasePath,
}: {
  listPath: string;
  detailBasePath: string;
}) {
  const { id = '' } = useParams();
  const { state } = useAuth();
  const navigate = useNavigate();
  const isAdmin = state.status === 'authenticated' && state.user.role === 'admin';
  const currency = state.status === 'authenticated' ? state.user.tenant.currency : 'INR';
  const lead = useLead(id);

  const back = (
    <Link
      to={listPath}
      className="inline-flex items-center gap-1 rounded text-sm font-semibold text-gray-600 hover:text-gray-900"
    >
      <ArrowLeftIcon className="size-4" />
      Back to leads
    </Link>
  );

  if (lead.isPending) {
    return (
      <div className="space-y-4">
        {back}
        <Panel>
          <SkeletonBlock label="Loading lead" rows={5} />
        </Panel>
      </div>
    );
  }
  if (lead.isError) {
    const notFound = toApiError(lead.error).status === 404;
    return (
      <div className="space-y-4">
        {back}
        <Panel>
          {notFound ? (
            <div role="alert" className="py-8 text-center">
              <p className="font-semibold text-gray-900">This lead doesn't exist or isn't yours.</p>
              <p className="mt-1 text-sm text-gray-600">It may have been reassigned or deleted.</p>
            </div>
          ) : (
            <ErrorState error={lead.error} onRetry={() => void lead.refetch()} />
          )}
        </Panel>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {back}
      <LeadTitle lead={lead.data} currency={currency} />
      <LeadDetail
        lead={lead.data}
        isAdmin={isAdmin}
        currency={currency}
        leadHref={(leadId) => `${detailBasePath}/${leadId}`}
        onDeleted={() => void navigate(listPath, { replace: true })}
      />
    </div>
  );
}

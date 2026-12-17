import { Badge } from '../../../components/ui/Badge';
import type { Lead } from '../types';

/** Response-time flags set by the rules (PRD SLA-1, SLA-2), with what each one means. */
export function LeadFlags({ flags }: { flags: Lead['flags'] }) {
  return (
    <>
      {flags.overdue && (
        <span title="Not contacted in time after it was assigned">
          <Badge tone="red">Overdue</Badge>
        </span>
      )}
      {flags.stale && (
        <span title="No activity for a while">
          <Badge tone="amber">Stale</Badge>
        </span>
      )}
    </>
  );
}

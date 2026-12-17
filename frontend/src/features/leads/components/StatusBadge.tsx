import { Badge } from '../../../components/ui/Badge';
import { STATUS_LABEL, STATUS_TONE } from '../rules';
import type { LeadStatus } from '../types';

export function StatusBadge({ status }: { status: LeadStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>;
}

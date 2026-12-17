import { STATUS_CLASS, STATUS_LABEL } from '../../lib/status';
import type { LeadStatus } from '../../features/leads/types';

export function StatusDot({ status, className = '' }: { status: LeadStatus; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block size-2 shrink-0 rounded-full ${STATUS_CLASS[status].solid} ${className}`}
    />
  );
}

export function StatusBadge({ status }: { status: LeadStatus }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${STATUS_CLASS[status].badge}`}
    >
      <StatusDot status={status} />
      {STATUS_LABEL[status]}
    </span>
  );
}

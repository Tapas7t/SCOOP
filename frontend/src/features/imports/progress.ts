import type { ImportJob } from './types';

export const isRunning = (job: Pick<ImportJob, 'status'> | undefined) =>
  job?.status === 'queued' || job?.status === 'processing';

export function percentDone(job: Pick<ImportJob, 'counts' | 'totalRows'>): number {
  if (job.totalRows === 0) return 0;
  return Math.min(100, Math.floor((job.counts.processed / job.totalRows) * 100));
}

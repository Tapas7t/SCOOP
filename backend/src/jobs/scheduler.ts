// Background jobs (node-cron). Started by server.ts only, never in tests.
import cron, { type ScheduledTask } from 'node-cron';
import { logger } from '../utils/logger.js';
import { sendDueFollowUpReminders } from './followUpReminders.js';

export interface JobDeps {
  /** Hourly: removes uploaded import files that were never confirmed. */
  cleanupImports: () => Promise<number>;
}

function guarded(name: string, run: () => Promise<number>) {
  return async () => {
    try {
      const count = await run();
      if (count > 0) logger.info('Job finished', { job: name, count });
    } catch (error) {
      logger.error('Job failed', {
        job: name,
        errorName: error instanceof Error ? error.name : typeof error,
      });
    }
  };
}

export function startJobs(deps: JobDeps): () => Promise<void> {
  const tasks: ScheduledTask[] = [
    cron.schedule(
      '* * * * *',
      guarded('follow-up-reminders', () => sendDueFollowUpReminders()),
      {
        name: 'follow-up-reminders',
        noOverlap: true,
      },
    ),
    cron.schedule('17 * * * *', guarded('import-cleanup', deps.cleanupImports), {
      name: 'import-cleanup',
      noOverlap: true,
    }),
  ];
  logger.info('Background jobs scheduled', { jobs: tasks.length });
  return async () => {
    for (const task of tasks) await task.stop();
  };
}

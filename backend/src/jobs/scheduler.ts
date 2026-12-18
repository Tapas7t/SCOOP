// Background jobs (node-cron). Started by server.ts only, never in tests.
import cron, { type ScheduledTask } from 'node-cron';
import { logger } from '../utils/logger.js';
import { sendDailyDigests } from './dailyDigest.js';
import { type EmailJobDeps, sendFollowUpEmails } from './followUpEmails.js';
import { sendDueFollowUpReminders } from './followUpReminders.js';
import { runPurgeJob } from './purgeDeleted.js';
import { runSlaRulesJob } from './slaRules.js';

export interface JobDeps extends EmailJobDeps {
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
    cron.schedule(
      '* * * * *',
      guarded('follow-up-emails', () => sendFollowUpEmails(deps)),
      { name: 'follow-up-emails', noOverlap: true },
    ),
    // Response-time rules (SLA-5): every 5 minutes.
    cron.schedule('*/5 * * * *', guarded('sla-rules', runSlaRulesJob), {
      name: 'sla-rules',
      noOverlap: true,
    }),
    // The digest goes out at 9:00 in each business's own time zone, so check every 5 minutes.
    cron.schedule(
      '*/5 * * * *',
      guarded('daily-digest', () => sendDailyDigests(deps)),
      { name: 'daily-digest', noOverlap: true },
    ),
    cron.schedule('17 * * * *', guarded('import-cleanup', deps.cleanupImports), {
      name: 'import-cleanup',
      noOverlap: true,
    }),
    // SET-4 / data retention: deleted businesses and leads, 30 days on. Daily at 03:40 UTC.
    cron.schedule(
      '40 3 * * *',
      guarded('purge-deleted', () => runPurgeJob()),
      {
        name: 'purge-deleted',
        noOverlap: true,
      },
    ),
  ];
  logger.info('Background jobs scheduled', { jobs: tasks.length });
  return async () => {
    for (const task of tasks) await task.stop();
  };
}

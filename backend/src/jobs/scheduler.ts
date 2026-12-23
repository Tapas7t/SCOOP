// Background jobs (node-cron). Started by server.ts only, never in tests.
//
// On a free host the API sleeps when idle, so the schedule only runs while it is awake. Every
// job is safe to run late and twice (atomic claims and per-business locks), and the frequent
// ones also run once right after start-up, so work missed while asleep is caught up at once
// instead of on the next tick. Nothing here wakes the server.
import cron, { type ScheduledTask } from 'node-cron';
import { logger } from '../utils/logger.js';
import { sendDailyDigests } from './dailyDigest.js';
import { type EmailJobDeps, sendFollowUpEmails } from './followUpEmails.js';
import { sendDueFollowUpReminders } from './followUpReminders.js';
import { runPurgeJob } from './purgeDeleted.js';
import { runSlaRulesJob } from './slaRules.js';

export interface JobDeps extends EmailJobDeps {
  /**
   * Every minute and at start-up: continues imports that wait or were cut off, also on another
   * instance. A started import normally begins at once; this is the safety net.
   */
  processImports: () => Promise<number>;
  /** Hourly: removes import files that no import needs any more. */
  cleanupImports: () => Promise<number>;
  /** Daily: the public demo reset (C8), when demo businesses are configured. */
  resetDemo?: () => Promise<number>;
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
  const reminders = guarded('follow-up-reminders', () => sendDueFollowUpReminders());
  const emails = guarded('follow-up-emails', () => sendFollowUpEmails(deps));
  const sla = guarded('sla-rules', runSlaRulesJob);
  const digest = guarded('daily-digest', () => sendDailyDigests(deps));
  const imports = guarded('import-queue', deps.processImports);
  const cleanup = guarded('import-cleanup', deps.cleanupImports);
  const tasks: ScheduledTask[] = [
    cron.schedule('* * * * *', imports, { name: 'import-queue', noOverlap: true }),
    cron.schedule('* * * * *', reminders, { name: 'follow-up-reminders', noOverlap: true }),
    cron.schedule('* * * * *', emails, { name: 'follow-up-emails', noOverlap: true }),
    // Response-time rules (SLA-5): every 5 minutes.
    cron.schedule('*/5 * * * *', sla, { name: 'sla-rules', noOverlap: true }),
    // The digest goes out at 9:00 in each business's own time zone, so check every 5 minutes.
    // A later run the same day still sends it (the day is claimed per business).
    cron.schedule('*/5 * * * *', digest, { name: 'daily-digest', noOverlap: true }),
    cron.schedule('17 * * * *', cleanup, { name: 'import-cleanup', noOverlap: true }),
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
  if (deps.resetDemo) {
    // Public demo (C8): daily at 03:55 UTC while awake; server.ts also runs it before listening.
    tasks.push(
      cron.schedule('55 3 * * *', guarded('demo-reset', deps.resetDemo), {
        name: 'demo-reset',
        noOverlap: true,
      }),
    );
  }
  logger.info('Background jobs scheduled', { jobs: tasks.length });
  // Catch-up after start-up (C10): one run of each frequent job now, one after the other.
  void (async () => {
    await reminders();
    await emails();
    await sla();
    await digest();
    await cleanup();
    await imports(); // last: a big one takes minutes
  })();
  return async () => {
    for (const task of tasks) await task.stop();
  };
}

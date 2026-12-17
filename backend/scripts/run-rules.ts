// `npm run rules:run`: dev only. Runs the response-time rules once (the same pass the server
// runs every 5 minutes), then the follow-up emails and the daily digest if they are due.
// Refuses in production. Prints counts only (no names, phone numbers or emails).
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { connectDatabase, describeDbError, disconnectDatabase } from '../src/config/db.js';
import { formatEnvProblems, parseEnv } from '../src/config/envSchema.js';
import { withoutTenantScope } from '../src/db/tenantContext.js';
import { sendDailyDigests } from '../src/jobs/dailyDigest.js';
import { sendFollowUpEmails } from '../src/jobs/followUpEmails.js';
import { runSlaRules } from '../src/jobs/slaRules.js';
import { migrateRuleSettings } from '../src/modules/settings/rules.js';
import { createMailer } from '../src/services/mailer.js';
import { configureLogger } from '../src/utils/logger.js';

const envPath = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envPath)) process.loadEnvFile(envPath);

const parsed = parseEnv(process.env);
if (!parsed.success) {
  console.log(
    ['Rules run aborted: invalid environment', ...formatEnvProblems(parsed.problems)].join('\n'),
  );
  process.exit(1);
}
const env = parsed.env;
if (env.NODE_ENV === 'production') {
  console.log('rules:run is for development only; the server runs the rules every 5 minutes.');
  process.exit(1);
}
configureLogger({ nodeEnv: env.NODE_ENV, level: 'info' });

try {
  await connectDatabase({ uri: env.MONGODB_URI, dnsServers: env.DNS_SERVERS });
  await withoutTenantScope('rules:run settings migration', () => migrateRuleSettings());
  const rules = await runSlaRules();
  const mailer = createMailer({
    nodeEnv: env.NODE_ENV,
    from: env.EMAIL_FROM,
    smtp:
      env.SMTP_HOST === undefined
        ? undefined
        : { host: env.SMTP_HOST, port: env.SMTP_PORT, user: env.SMTP_USER, pass: env.SMTP_PASS },
  });
  const deps = { mailer, clientUrl: env.CLIENT_URL };
  const reminders = await sendFollowUpEmails(deps);
  const digests = await sendDailyDigests(deps);
  console.log(
    [
      'Rules run finished.',
      `  Businesses checked: ${String(rules.tenants)} (skipped while busy: ${String(rules.skipped)})`,
      `  Newly overdue: ${String(rules.overdue)}`,
      `  Newly stale: ${String(rules.stale)}`,
      `  Flags cleared: ${String(rules.cleared)}`,
      `  Reassigned by rule: ${String(rules.reassigned)}`,
      `  Follow-up reminder emails: ${String(reminders)}`,
      `  Daily digests: ${String(digests)}`,
      '  Open the app: flagged leads show Overdue / Stale badges; the bell has the new alerts.',
    ].join('\n'),
  );
} catch (error) {
  console.log('Rules run failed', describeDbError(error));
  process.exitCode = 1;
} finally {
  await disconnectDatabase().catch(() => undefined);
}

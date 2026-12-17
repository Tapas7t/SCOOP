// `npm run db:backfill-closed-at`: one-off migration for the Leads "closed between" filter.
// Sets closedAt on Won / Lost leads that don't have one yet, from the latest status change to
// that status in the lead's history (or the lead's last update when there is none).
// Idempotent: leads that already have closedAt are left alone. Prints counts only.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { connectDatabase, describeDbError, disconnectDatabase } from '../src/config/db.js';
import { formatEnvProblems, parseEnv } from '../src/config/envSchema.js';
import { withoutTenantScope } from '../src/db/tenantContext.js';
import { Activity } from '../src/modules/leads/activity.model.js';
import { Lead } from '../src/modules/leads/lead.model.js';
import { configureLogger } from '../src/utils/logger.js';

const envPath = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envPath)) process.loadEnvFile(envPath);

const parsed = parseEnv(process.env);
if (!parsed.success) {
  console.log(
    ['Backfill aborted: invalid environment', ...formatEnvProblems(parsed.problems)].join('\n'),
  );
  process.exit(1);
}
const env = parsed.env;
configureLogger({ nodeEnv: env.NODE_ENV, level: 'warn' });

try {
  await connectDatabase({ uri: env.MONGODB_URI, dnsServers: env.DNS_SERVERS });
  const updated = await withoutTenantScope(
    'migration: backfill closedAt on closed leads (every tenant)',
    async () => {
      const leads = await Lead.find({ status: { $in: ['won', 'lost'] }, closedAt: null }).select(
        '_id tenantId status updatedAt',
      );
      let count = 0;
      for (const lead of leads) {
        const last = await Activity.findOne({
          tenantId: lead.tenantId,
          leadId: lead._id,
          type: 'status_changed',
          'payload.to': lead.status,
        })
          .sort({ createdAt: -1 })
          .select('createdAt');
        await Lead.updateOne(
          { _id: lead._id, tenantId: lead.tenantId, closedAt: null },
          { $set: { closedAt: last?.createdAt ?? lead.updatedAt } },
          { timestamps: false },
        );
        count += 1;
      }
      return count;
    },
  );
  console.log(`Backfill complete: closedAt set on ${String(updated)} closed lead(s).`);
} catch (error) {
  console.log('Backfill failed:', JSON.stringify(describeDbError(error)));
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}

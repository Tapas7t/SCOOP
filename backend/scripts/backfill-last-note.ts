// `npm run db:backfill-last-note`: one-off migration for the note preview in the Leads list.
// Sets lastNote on leads that don't have one yet, from the newest activity in the lead's history
// that carries a note (a plain note, or one added with a call, WhatsApp or status change).
// Idempotent: leads that already have lastNote are left alone. Prints counts only.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Types } from 'mongoose';
import { connectDatabase, describeDbError, disconnectDatabase } from '../src/config/db.js';
import { formatEnvProblems, parseEnv } from '../src/config/envSchema.js';
import { withoutTenantScope } from '../src/db/tenantContext.js';
import { Activity } from '../src/modules/leads/activity.model.js';
import { Lead } from '../src/modules/leads/lead.model.js';
import { notePreview } from '../src/modules/leads/lead.rules.js';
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
    'migration: backfill lastNote on leads (every tenant)',
    async () => {
      // Newest noted activity per lead, in one pass.
      const latest = await Activity.aggregate<{
        _id: Types.ObjectId;
        tenantId: Types.ObjectId;
        note: string;
        by: Types.ObjectId | null;
        at: Date;
      }>([
        { $match: { 'payload.note': { $type: 'string', $ne: '' } } },
        { $sort: { createdAt: -1 } },
        {
          $group: {
            _id: '$leadId',
            tenantId: { $first: '$tenantId' },
            note: { $first: '$payload.note' },
            by: { $first: '$actorId' },
            at: { $first: '$createdAt' },
          },
        },
      ]);
      let count = 0;
      for (const row of latest) {
        const result = await Lead.updateOne(
          { _id: row._id, tenantId: row.tenantId, isDeleted: false, lastNote: null },
          { $set: { lastNote: { text: notePreview(row.note), by: row.by ?? null, at: row.at } } },
          { timestamps: false },
        );
        count += result.modifiedCount;
      }
      return count;
    },
  );
  console.log(`Backfill complete: lastNote set on ${String(updated)} lead(s).`);
} catch (error) {
  console.log('Backfill failed:', JSON.stringify(describeDbError(error)));
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}

// `npm run db:reset-demo`: the manual demo reset (C8). Needs --yes to change anything:
//   npm run db:reset-demo -- --dry-run      what would be removed; changes nothing
//   npm run db:reset-demo -- --yes          reset the demo businesses in DEMO_TENANT_IDS that are due
//   npm run db:reset-demo -- --yes --force  ignore the 20-hour interval
// Without --yes it explains this and exits before reading .env or connecting. The safety checks
// always apply: a business that isn't marked demo, or holds any user without an @demo.invalid
// address, is refused and left untouched. Prints ids, results and counts only.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { connectDatabase, describeDbError, disconnectDatabase } from '../src/config/db.js';
import type { DnsServers } from '../src/config/dns.js';
import { formatEnvProblems, parseEnv } from '../src/config/envSchema.js';
import { resetDemoTenants } from '../src/modules/demo/demoReset.js';
import { runResetDemoCli } from '../src/modules/demo/resetDemoCli.js';
import { configureLogger } from '../src/utils/logger.js';

let uri = '';
let dnsServers: DnsServers;

process.exitCode = await runResetDemoCli(process.argv.slice(2), {
  loadEnv: () => {
    const envPath = fileURLToPath(new URL('../.env', import.meta.url));
    if (existsSync(envPath)) process.loadEnvFile(envPath);
    const parsed = parseEnv(process.env);
    if (!parsed.success) return { problems: formatEnvProblems(parsed.problems) };
    configureLogger({ nodeEnv: parsed.env.NODE_ENV, level: 'warn' });
    uri = parsed.env.MONGODB_URI;
    dnsServers = parsed.env.DNS_SERVERS;
    return { tenantIds: parsed.env.DEMO_TENANT_IDS ?? [] };
  },
  connect: () => connectDatabase({ uri, dnsServers }),
  disconnect: () => disconnectDatabase(),
  reset: resetDemoTenants,
  print: (line) => {
    console.log(line);
  },
  describeError: describeDbError,
});

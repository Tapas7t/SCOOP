// Optional DNS override for MongoDB SRV lookups.
// Dev only: on some machines Node's resolver points at a DNS server that isn't running
// (e.g. 127.0.0.1), so `mongodb+srv://` URIs fail with "querySrv ECONNREFUSED".
// Leave DNS_SERVERS unset in production so the host's own DNS is used.
import dns from 'node:dns';
import { z } from 'zod';

const ipAddress = z.union([z.ipv4(), z.ipv6()], {
  error: 'each entry must be an IPv4 or IPv6 address',
});

/** DNS_SERVERS: comma-separated IP addresses. Unset or empty = use system DNS. */
export const dnsServersSchema = z
  .string()
  .optional()
  .transform((raw) =>
    raw === undefined
      ? []
      : raw
          .split(',')
          .map((entry) => entry.trim())
          .filter((entry) => entry.length > 0),
  )
  .pipe(z.array(ipAddress));

export type DnsServers = z.output<typeof dnsServersSchema>;

/**
 * Point Node's resolver at the given servers. Call once at startup, before any database connection.
 * Returns true when an override was applied.
 */
export function applyDnsServers(servers: DnsServers, log: (message: string) => void): boolean {
  if (servers.length === 0) return false;
  dns.setServers(servers);
  log('Using custom DNS servers');
  return true;
}

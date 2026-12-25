// CSV export of the filtered leads (PRD REP-6, §8). Admins only; every export is audited with
// its filters and row count (never the contents). Streams with a cursor, so a large business
// doesn't load every lead into memory. Cells starting with = + - @ (or tab / CR) are prefixed
// with ' so spreadsheet apps treat them as text, not formulas.
import type { Response } from 'express';
import { csvLine } from '../imports/csvFile.js';
import { dealValueOf } from '../settings/rules.js';
import { Tenant } from '../tenants/tenant.model.js';
import { User } from '../users/user.model.js';
import { Lead } from './lead.model.js';
import type { ExportLeadsQuery } from './leads.schemas.js';
import { type Actor, leadListFilter, SORTS } from './leads.service.js';

/** 'Won value' is replaced by the business's own name for it, or dropped when off (SET-6). */
const HEADER = [
  'Name',
  'Phone',
  'Email',
  'City',
  'Source',
  'Status',
  'Agent',
  'Lost reason',
  'Won value',
  'Do not call',
  'Created',
  'Last activity',
  'Next follow-up',
  'Closed',
];

/** "2026-12-18 14:05" in the business time zone (the server decides, not the browser). */
function localTime(timeZone: string) {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return (at: Date | null | undefined) => (at ? format.format(at).replace(', ', ' ') : '');
}

/**
 * Writes the CSV to `res`; returns how many leads were written. Leaves the response open: the
 * caller ends it once the export is audited, so a finished download always has its audit entry.
 */
export async function exportLeadsCsv(
  query: ExportLeadsQuery,
  actor: Actor & { tenantId: string },
  res: Response,
): Promise<{ count: number; fileName: string }> {
  const tenant = await Tenant.findById(actor.tenantId)
    .select('timezone currency settings.dealValue')
    .orFail();
  const dealValue = dealValueOf(tenant);
  const VALUE_COLUMN = HEADER.indexOf('Won value');
  const withValue = <T>(cells: T[]): T[] =>
    dealValue.enabled ? cells : cells.filter((_cell, i) => i !== VALUE_COLUMN);
  const at = localTime(tenant.timezone);
  const filter = await leadListFilter(query, actor);
  const agents = new Map((await User.find({}).select('name')).map((u) => [u.id, u.name] as const));
  const today = at(new Date()).slice(0, 10);
  const fileName = `scoop-leads-${today}.csv`;

  res.status(200);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('Cache-Control', 'no-store');
  // Byte-order mark: Excel then reads the file as UTF-8 (names in Hindi, ₹, etc.).
  res.write('﻿');
  res.write(csvLine(withValue(HEADER.map((h, i) => (i === VALUE_COLUMN ? dealValue.label : h)))));

  let count = 0;
  const sort = SORTS[query.sort] as Record<string, 1 | -1>;
  const cursor = Lead.find(filter).sort(sort).lean().cursor({ batchSize: 500 });
  for await (const lead of cursor) {
    const line = csvLine(
      withValue([
        lead.name,
        lead.phoneE164 ?? '',
        lead.email ?? '',
        lead.city ?? '',
        lead.source ?? '',
        lead.status,
        lead.assignedTo ? (agents.get(lead.assignedTo.toString()) ?? '') : 'Unassigned',
        lead.lostReason ?? '',
        lead.status === 'won' && typeof lead.wonValue === 'number'
          ? (lead.wonValue / 100).toFixed(2)
          : '',
        lead.doNotCall ? 'Yes' : 'No',
        at(lead.createdAt),
        at(lead.lastActivityAt),
        at(lead.nextFollowUpAt),
        at(lead.closedAt),
      ]),
    );
    count += 1;
    // Respect back-pressure from slow clients.
    if (!res.write(line)) await new Promise((resolve) => res.once('drain', resolve));
  }
  return { count, fileName };
}

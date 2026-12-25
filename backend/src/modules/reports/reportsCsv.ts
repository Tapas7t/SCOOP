// CSV versions of the period reports. Every cell comes from the JSON result of
// periodReport.service, so a download always matches the screen (formatting only:
// durations in minutes to 1 decimal, amounts in major units, empty cell = no value).
import { csvLine } from '../imports/csvFile.js';
import type { Metrics, PeriodDetail, PeriodsReport } from './periodReport.service.js';

export type CsvReport = 'periods' | 'agents' | 'sources' | 'lostReasons';

type Cell = string | number | boolean | null;

const text = (value: Cell) => (value === null ? '' : String(value));
export const minutes = (ms: number | null) => (ms === null ? '' : (ms / 60_000).toFixed(1));
export const money = (minor: number | null, minorUnits: number) =>
  minor === null ? '' : (minor / 10 ** minorUnits).toFixed(minorUnits);

const line = (cells: Cell[]) => csvLine(cells.map(text));

const METRIC_HEADERS = (amounts: boolean) => [
  'Leads created',
  'Contacted',
  'Qualified',
  'Won now (of created)',
  'Cohort conversion %',
  'Won (closed in period)',
  'Lost (closed in period)',
  ...(amounts ? ['Won value'] : []),
  'First contacts made',
  'Calls logged',
  'Messages logged',
  'First contacts owned',
  'Median response (working minutes)',
  'Response not measured',
  'SLA met',
  'SLA missed',
  'SLA rate %',
  'SLA not applicable',
  'SLA not recorded',
  'Assignments received',
];

function metricCells(m: Metrics, amounts: boolean, minorUnits: number): Cell[] {
  return [
    m.cohort.leadsCreated,
    m.cohort.contacted,
    m.cohort.qualified,
    m.cohort.wonNow,
    m.cohort.conversion,
    m.outcomes.won,
    m.outcomes.lost,
    ...(amounts ? [money(m.outcomes.wonValue, minorUnits)] : []),
    m.contactWork.firstContactsMade,
    m.contactWork.callsLogged,
    m.contactWork.messagesLogged,
    m.firstContact.owned,
    minutes(m.firstContact.medianResponseMs),
    m.firstContact.responseNotMeasured,
    m.firstContactSla.met,
    m.firstContactSla.missed,
    m.firstContactSla.rate,
    m.firstContactSla.notApplicable,
    m.firstContactSla.notRecorded,
    m.assignments.received,
  ];
}

export function periodsCsv(report: PeriodsReport): string {
  const amounts = report.dealValue.enabled;
  const units = report.currency.minorUnits;
  const rows = [line(['Period', 'Partial', ...METRIC_HEADERS(amounts)])];
  for (const p of report.periods) {
    rows.push(line([p.period, p.partial ? 'yes' : 'no', ...metricCells(p, amounts, units)]));
  }
  rows.push(line(['Total', '', ...metricCells(report.totals, amounts, units)]));
  return rows.join('');
}

export function agentsCsv(detail: PeriodDetail): string {
  const amounts = detail.dealValue.enabled;
  const units = detail.currency.minorUnits;
  const rows = [line(['Agent', 'Status', ...METRIC_HEADERS(amounts), 'Open now', 'Overdue now'])];
  for (const a of detail.agents) {
    rows.push(
      line([a.name, a.status ?? '', ...metricCells(a, amounts, units), a.openNow, a.overdueNow]),
    );
  }
  return rows.join('');
}

export function sourcesCsv(detail: PeriodDetail): string {
  const amounts = detail.dealValue.enabled;
  const units = detail.currency.minorUnits;
  const rows = [
    line([
      'Source',
      'Leads created',
      'Won now (of created)',
      'Cohort conversion %',
      'Won (closed in period)',
      'Lost (closed in period)',
      ...(amounts ? ['Won value'] : []),
      'First contacts owned',
      'SLA met',
      'SLA missed',
      'SLA rate %',
    ]),
  ];
  for (const s of detail.sources) {
    rows.push(
      line([
        s.label,
        s.leadsCreated,
        s.wonNow,
        s.conversion,
        s.won,
        s.lost,
        ...(amounts ? [money(s.wonValue, units)] : []),
        s.firstContactsOwned,
        s.slaMet,
        s.slaMissed,
        s.slaRate,
      ]),
    );
  }
  return rows.join('');
}

export function lostReasonsCsv(detail: PeriodDetail): string {
  const rows = [line(['Lost reason', 'Count'])];
  for (const r of detail.lostReasons) rows.push(line([r.reason ?? '(none)', r.count]));
  return rows.join('');
}

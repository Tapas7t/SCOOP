import { useSearchParams } from 'react-router';
import { type Range } from '../dashboard/drillDown';

export type ReportMode = 'monthly' | 'yearly';

export const MONTH_OPTIONS = [
  { value: '1', label: 'January' },
  { value: '2', label: 'February' },
  { value: '3', label: 'March' },
  { value: '4', label: 'April' },
  { value: '5', label: 'May' },
  { value: '6', label: 'June' },
  { value: '7', label: 'July' },
  { value: '8', label: 'August' },
  { value: '9', label: 'September' },
  { value: '10', label: 'October' },
  { value: '11', label: 'November' },
  { value: '12', label: 'December' },
] as const;

export interface ReportPeriodState {
  mode: ReportMode;
  year: number;
  month: number;
  agentId: string;
  periodKey: string;
  range: Range;
  periodLabel: string;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

export function yearOptions(now = new Date()): number[] {
  const current = now.getFullYear();
  return [current, current - 1, current - 2, current - 3, current - 4];
}

export function periodKeyFor(mode: ReportMode, year: number, month: number): string {
  return mode === 'yearly' ? String(year) : `${String(year)}-${pad2(month)}`;
}

export function rangeForPeriod(mode: ReportMode, year: number, month: number): Range {
  if (mode === 'yearly') {
    return { from: `${String(year)}-01-01`, to: `${String(year)}-12-31` };
  }
  const lastDay = new Date(year, month, 0).getDate();
  return {
    from: `${String(year)}-${pad2(month)}-01`,
    to: `${String(year)}-${pad2(month)}-${pad2(lastDay)}`,
  };
}

export function formatPeriodLabel(mode: ReportMode, year: number, month: number): string {
  if (mode === 'yearly') return String(year);
  return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' }).format(
    new Date(year, month - 1, 1),
  );
}

function parseIntInRange(raw: string | null, min: number, max: number, fallback: number): number {
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const n = Number(raw);
  return n >= min && n <= max ? n : fallback;
}

/** URL-backed Monthly / Yearly period and optional agent filter for /admin/reports. */
export function useReportPeriod(now = new Date()): {
  state: ReportPeriodState;
  setMode: (mode: ReportMode) => void;
  setYear: (year: number) => void;
  setMonth: (month: number) => void;
  setAgentId: (agentId: string) => void;
} {
  const [params, setParams] = useSearchParams();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  const mode: ReportMode = params.get('mode') === 'yearly' ? 'yearly' : 'monthly';
  const year = parseIntInRange(params.get('year'), currentYear - 10, currentYear + 1, currentYear);
  const month = parseIntInRange(params.get('month'), 1, 12, currentMonth);
  const agentId = params.get('agent') ?? '';

  const update = (patch: {
    mode?: ReportMode;
    year?: number;
    month?: number;
    agentId?: string;
  }) => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        const nextMode = patch.mode ?? mode;
        const nextYear = patch.year ?? year;
        const nextMonth = patch.month ?? month;
        const nextAgent = patch.agentId ?? agentId;

        next.set('mode', nextMode);
        next.set('year', String(nextYear));
        if (nextMode === 'monthly') next.set('month', String(nextMonth));
        else next.delete('month');

        if (nextAgent) next.set('agent', nextAgent);
        else next.delete('agent');

        return next;
      },
      { replace: true },
    );
  };

  return {
    state: {
      mode,
      year,
      month,
      agentId,
      periodKey: periodKeyFor(mode, year, month),
      range: rangeForPeriod(mode, year, month),
      periodLabel: formatPeriodLabel(mode, year, month),
    },
    setMode: (m) => {
      update({ mode: m });
    },
    setYear: (y) => {
      update({ year: y });
    },
    setMonth: (m) => {
      update({ month: m });
    },
    setAgentId: (a) => {
      update({ agentId: a });
    },
  };
}

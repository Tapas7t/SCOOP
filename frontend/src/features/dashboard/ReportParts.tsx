// Dashboard pieces shared by the Dashboard and the Agent page: the date control, the summary
// strip and the pipeline. Every number links to the Leads list with matching URL filters.
import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router';
import CountUp from '../../components/bits/CountUp';
import SpotlightCard from '../../components/bits/SpotlightCard';
import { DateRangePicker } from '../../components/ui/DateRangePicker';
import { Panel } from '../../components/ui/Panel';
import { Segment, SegmentedControl } from '../../components/ui/SegmentedControl';
import { Skeleton } from '../../components/ui/Skeleton';
import { StatusDot } from '../../components/ui/StatusBadge';
import { formatRangeShort, matchPreset, PRESETS, presetRange } from '../../lib/dateRange';
import { formatMoney } from '../../lib/format';
import { STATUS_CLASS, STATUS_LABEL, STATUS_ORDER } from '../../lib/status';
import type { LeadStatus } from '../leads/types';
import type { ReportSummary } from './api';
import { type Drill, leadsHref, type Range } from './drillDown';

export type { Range } from './drillDown';

/** Segment labels: [phone, wider]. The full label is the button's accessible name. */
const SHORT: Record<string, [string, string]> = {
  '7d': ['7d', '7 days'],
  '30d': ['30d', '30 days'],
  month: ['Month', 'This month'],
  '90d': ['90d', '90 days'],
};

/** Segmented presets plus Custom, which opens a from–to calendar. */
export function DateRangeControl({
  range,
  onChange,
}: {
  range: Range;
  onChange: (r: Range) => void;
}) {
  const active = matchPreset(range);
  return (
    <div className="relative max-w-full">
      <SegmentedControl label="Date range">
        {PRESETS.map((p) => (
          <Segment
            key={p.id}
            pressed={active === p.id}
            aria-label={p.label}
            onClick={() => {
              onChange(presetRange(p.id));
            }}
          >
            <span className="sm:hidden">{SHORT[p.id]?.[0]}</span>
            <span className="hidden sm:inline">{SHORT[p.id]?.[1]}</span>
          </Segment>
        ))}
        <DateRangePicker
          label="Custom date range"
          value={range}
          onChange={onChange}
          segment={{
            pressed: active === null,
            text: active === null ? formatRangeShort(range) : 'Custom',
          }}
        />
      </SegmentedControl>
    </div>
  );
}

const num = (v: number) => v.toLocaleString('en-IN');

function NumberLink({ to, children, label }: { to: string; children: ReactNode; label: string }) {
  return (
    <Link
      to={to}
      aria-label={label}
      className="rounded-md tabular-nums decoration-brand-300 decoration-2 underline-offset-4 hover:text-brand-700 hover:underline"
    >
      {children}
    </Link>
  );
}

/** Brand-blue spotlight that follows the pointer (React Bits), on a white panel. */
export function SpotlightPanel({
  className = '',
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <SpotlightCard
      theme="light"
      spotlightColor="#2240ae"
      intensity={0.6}
      borderGlow={0.8}
      spotlightSize={280}
      className={`rounded-xl border border-gray-200 bg-white shadow-panel ${className}`}
      // Our own border draws the edge; hide the card's built-in hairline.
      style={{ '--spotlight-card-border': 'transparent' } as CSSProperties}
    >
      {children}
    </SpotlightCard>
  );
}

/** One panel, six figures divided by hairlines; the figures count up (React Bits CountUp). */
export function SummaryStrip({
  data,
  range,
  currency,
  agent,
}: {
  data: ReportSummary;
  range: Range;
  currency: string;
  agent?: string;
}) {
  const t = data.totals;
  const href = (drill: Drill) => leadsHref(range, { ...drill, ...(agent ? { agent } : {}) });
  const whole = (v: number) => num(Math.round(v));
  // Whole rupees while counting; the exact amount (paise included) at the end.
  const money = (v: number) =>
    formatMoney(v >= t.wonValue ? t.wonValue : Math.round(v / 100) * 100, currency);
  const percent = (v: number) => `${(Math.round(v * 10) / 10).toLocaleString('en-IN')}%`;
  const items: {
    label: string;
    value: number | null;
    format: (v: number) => string;
    hint?: string;
    to: string;
    accent?: boolean;
  }[] = [
    { label: 'Leads', value: t.leads, format: whole, hint: 'created in the period', to: href({}) },
    {
      label: 'Open',
      value: t.open,
      format: whole,
      hint: 'still being worked',
      to: href({ status: 'new,contacted,qualified' }),
    },
    {
      label: 'Won',
      value: t.won,
      format: whole,
      hint: 'closed in the period',
      to: href({ status: 'won', closed: true }),
      accent: true,
    },
    {
      label: 'Won value',
      value: t.wonValue,
      format: money,
      hint: 'closed in the period',
      to: href({ status: 'won', closed: true }),
      accent: true,
    },
    {
      label: 'Lost',
      value: t.lost,
      format: whole,
      hint: 'closed in the period',
      to: href({ status: 'lost', closed: true }),
    },
    {
      label: 'Conversion',
      value: t.conversion,
      format: percent,
      hint: 'of leads created, now won',
      to: href({ status: 'won' }),
    },
  ];
  return (
    <section aria-label="Summary">
      <SpotlightPanel>
        {/* Hairlines are drawn per cell (right and bottom); the panel clips the outer ones.
            Columns follow the panel's own width (container query), not the window's: beside the
            sidebar a 1280px window leaves ~100px per cell in six columns, too narrow for ₹6,50,000. */}
        <div className="@container">
          <dl className="-mr-px -mb-px grid grid-cols-2 @lg:grid-cols-3 @5xl:grid-cols-6">
            {items.map((item) => {
              const final = item.value === null ? '—' : item.format(item.value);
              return (
                <div
                  key={item.label}
                  className="px-4 py-4 shadow-[inset_-1px_0_0_var(--color-gray-100),inset_0_-1px_0_var(--color-gray-100)] md:px-5"
                >
                  <dt className="flex items-center gap-1.5 text-sm font-medium text-gray-500">
                    {item.accent && (
                      <span aria-hidden="true" className="size-1.5 rounded-full bg-accent-500" />
                    )}
                    {item.label}
                  </dt>
                  <dd
                    className={`mt-1 font-bold tracking-tight text-gray-900 ${
                      final.length > 9 ? 'text-xl @lg:text-2xl' : 'text-2xl @lg:text-3xl'
                    }`}
                  >
                    <NumberLink to={item.to} label={`${item.label}: ${final}. Show these leads`}>
                      {item.value === null ? (
                        final
                      ) : (
                        <CountUp to={item.value} formatter={item.format} duration={1.2} />
                      )}
                    </NumberLink>
                  </dd>
                  {item.hint && <dd className="mt-0.5 text-xs text-gray-500">{item.hint}</dd>}
                </div>
              );
            })}
          </dl>
        </div>
      </SpotlightPanel>
    </section>
  );
}

const STAGE_LABEL = {
  new: 'New',
  contacted: 'Contacted',
  qualified: 'Qualified',
  won: 'Won',
} as const;

/** The funnel and where the leads are now, in one panel. */
export function PipelinePanel({
  data,
  range,
  agent,
}: {
  data: ReportSummary;
  range: Range;
  agent?: string;
}) {
  const top = data.funnel[0]?.count ?? 0;
  const withAgent = (drill: Drill) => leadsHref(range, { ...drill, ...(agent ? { agent } : {}) });
  const stageHref = (stage: ReportSummary['funnel'][number]['stage']) =>
    stage === 'new'
      ? withAgent({})
      : stage === 'won'
        ? withAgent({ status: 'won' })
        : withAgent({ reached: stage });
  const total = STATUS_ORDER.reduce((sum, s) => sum + data.byStatus[s], 0);

  return (
    <Panel
      title="Pipeline"
      description="How far the leads created in this period got, and where they are now."
    >
      {top === 0 ? (
        <p className="py-8 text-center text-sm text-gray-500">
          No leads were created in this period.
        </p>
      ) : (
        <div className="space-y-6">
          <ol aria-label="Funnel" className="space-y-3">
            {data.funnel.map((f, i) => {
              const prev = i === 0 ? null : (data.funnel[i - 1]?.count ?? 0);
              const ofPrev =
                prev === null || prev === 0 ? null : Math.round((f.count / prev) * 100);
              const width = top === 0 ? 0 : Math.max((f.count / top) * 100, f.count > 0 ? 2 : 0);
              return (
                <li
                  key={f.stage}
                  className="grid grid-cols-[6rem_1fr_5.5rem] items-center gap-3 sm:grid-cols-[8rem_1fr_8rem]"
                >
                  <span className="flex items-center gap-2 text-sm font-medium text-gray-700">
                    <StatusDot status={f.stage} />
                    {STAGE_LABEL[f.stage]}
                  </span>
                  <span className="h-7 rounded-md bg-gray-100" aria-hidden="true">
                    <span
                      className={`block h-full rounded-md ${STATUS_CLASS[f.stage].solid} transition-[width] duration-500`}
                      style={{ width: `${String(width)}%` }}
                    />
                  </span>
                  <span className="flex items-baseline justify-end gap-2 text-right">
                    <span className="text-base font-bold text-gray-900">
                      <NumberLink
                        to={stageHref(f.stage)}
                        label={`${STAGE_LABEL[f.stage]}: ${num(f.count)} leads. Show them`}
                      >
                        {num(f.count)}
                      </NumberLink>
                    </span>
                    <span className="w-12 text-xs text-gray-500 tabular-nums">
                      {ofPrev === null ? '' : `${String(ofPrev)}%`}
                      {ofPrev !== null && <span className="sr-only"> of the step before</span>}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>

          <div className="border-t border-gray-100 pt-5">
            <h3 className="text-sm font-semibold text-gray-900">Where they are now</h3>
            <div
              className="mt-3 flex h-3 overflow-hidden rounded-full bg-gray-100"
              aria-hidden="true"
            >
              {STATUS_ORDER.map((s) =>
                data.byStatus[s] === 0 ? null : (
                  <span
                    key={s}
                    className={STATUS_CLASS[s].solid}
                    style={{ width: `${String((data.byStatus[s] / Math.max(total, 1)) * 100)}%` }}
                  />
                ),
              )}
            </div>
            <ul aria-label="By status now" className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
              {STATUS_ORDER.map((s: LeadStatus) => (
                <li key={s} className="flex items-center gap-2 text-sm text-gray-600">
                  <StatusDot status={s} />
                  {STATUS_LABEL[s]}
                  <span className="font-semibold text-gray-900">
                    <NumberLink
                      to={withAgent({ status: s })}
                      label={`${STATUS_LABEL[s]} now: ${num(data.byStatus[s])}. Show them`}
                    >
                      {num(data.byStatus[s])}
                    </NumberLink>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Panel>
  );
}

export function ReportSkeleton() {
  return (
    <div role="status" className="space-y-6">
      <span className="sr-only">Loading the numbers</span>
      <div className="@container">
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-gray-200 bg-gray-100 @lg:grid-cols-3 @5xl:grid-cols-6">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="space-y-2 bg-white p-5">
              <Skeleton className="h-3.5 w-16" />
              <Skeleton className="h-8 w-20" />
            </div>
          ))}
        </div>
      </div>
      <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-5">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-7" />
        ))}
      </div>
    </div>
  );
}

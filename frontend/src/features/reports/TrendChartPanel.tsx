import { useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { EmptyState, ErrorState } from '../../components/ui/EmptyState';
import { Panel } from '../../components/ui/Panel';
import { Segment, SegmentedControl } from '../../components/ui/SegmentedControl';
import { TableShell, TD, TH } from '../../components/ui/Table';
import type { ReportTrendsResult, ReportTrendBucket } from './api';
import type { ReportMode } from './period';

const num = (v: number) => v.toLocaleString('en-IN');

interface TrendChartPanelProps {
  mode: ReportMode;
  periodLabel: string;
  trends?: ReportTrendsResult;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  onRetry: () => void;
}

export function TrendChartPanel({
  mode,
  periodLabel,
  trends,
  isLoading,
  isError,
  error,
  onRetry,
}: TrendChartPanelProps) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const [activeKey, setActiveKey] = useState<string | null>(null);

  const buckets = trends?.buckets ?? [];
  const maxLeads = Math.max(...buckets.map((b) => b.leads), 1);
  const activeBucket: ReportTrendBucket | undefined =
    buckets.find((b) => b.key === activeKey) ?? buckets[0];

  return (
    <Panel
      title="Lead Volume & Outcomes"
      description={
        mode === 'yearly'
          ? `Monthly lead intake and outcomes across ${periodLabel}.`
          : `Daily lead intake and outcomes during ${periodLabel}.`
      }
      actions={
        trends?.available && buckets.length > 0 ? (
          <SegmentedControl label="Trend view">
            <Segment
              pressed={view === 'chart'}
              onClick={() => {
                setView('chart');
              }}
            >
              Chart
            </Segment>
            <Segment
              pressed={view === 'table'}
              onClick={() => {
                setView('table');
              }}
            >
              Table
            </Segment>
          </SegmentedControl>
        ) : undefined
      }
    >
      {isError ? (
        <ErrorState error={error} onRetry={onRetry} />
      ) : isLoading && !trends ? (
        <div className="h-44 animate-pulse rounded-lg bg-gray-100" />
      ) : trends && !trends.available ? (
        <Alert tone="info">
          Time-series trend buckets are awaiting the backend <code>GET /reports/trends</code>{' '}
          endpoint. Period totals, pipeline stages, agent metrics, lead sources, SLA metrics, and
          CSV export below reflect live <code>/reports/summary</code> data.
        </Alert>
      ) : buckets.length === 0 ? (
        <EmptyState title="No trend activity in this period">
          Leads created or closed in {periodLabel} will appear here.
        </EmptyState>
      ) : view === 'table' ? (
        <TableShell minWidth={560} label="Lead volume and outcomes by period">
          <thead className="border-b border-gray-100 bg-gray-50/70">
            <tr>
              <th scope="col" className={TH}>
                Period
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Leads
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Contacted
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Won
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Lost
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Won rate
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {buckets.map((b) => {
              const rate = b.leads > 0 ? Math.round((b.won / b.leads) * 1000) / 10 : null;
              return (
                <tr key={b.key} className="hover:bg-gray-50/60">
                  <th scope="row" className={`${TD} font-semibold text-gray-900`}>
                    {b.label}
                  </th>
                  <td className={`${TD} text-right tabular-nums`}>{num(b.leads)}</td>
                  <td className={`${TD} text-right tabular-nums`}>{num(b.contacted)}</td>
                  <td
                    className={`${TD} text-right font-semibold text-status-won-text tabular-nums`}
                  >
                    {num(b.won)}
                  </td>
                  <td className={`${TD} text-right text-status-lost-text tabular-nums`}>
                    {num(b.lost)}
                  </td>
                  <td className={`${TD} text-right tabular-nums`}>
                    {rate === null ? '—' : `${rate.toLocaleString('en-IN')}%`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableShell>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-100 bg-gray-50 px-3.5 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <span className="inline-flex items-center gap-1.5 text-gray-700">
                <span className="size-2.5 rounded-xs bg-brand-500" aria-hidden="true" />
                Leads
              </span>
              <span className="inline-flex items-center gap-1.5 text-gray-700">
                <span className="size-2.5 rounded-xs bg-status-won" aria-hidden="true" />
                Won
              </span>
              <span className="inline-flex items-center gap-1.5 text-gray-700">
                <span className="size-2.5 rounded-xs bg-status-lost" aria-hidden="true" />
                Lost
              </span>
            </div>
            {activeBucket && (
              <div className="font-medium text-gray-700 tabular-nums" aria-live="polite">
                <span className="font-semibold text-gray-900">{activeBucket.label}:</span>{' '}
                {num(activeBucket.leads)} leads · {num(activeBucket.contacted)} contacted ·{' '}
                {num(activeBucket.won)} won · {num(activeBucket.lost)} lost
              </div>
            )}
          </div>

          <div
            role="list"
            aria-label={`Lead volume trend for ${periodLabel}`}
            className="flex h-48 items-end gap-1.5 overflow-x-auto pb-1 sm:gap-2"
          >
            {buckets.map((b) => {
              const leadsPct = Math.max((b.leads / maxLeads) * 100, b.leads > 0 ? 6 : 0);
              const wonPct = Math.max((b.won / maxLeads) * 100, b.won > 0 ? 6 : 0);
              const lostPct = Math.max((b.lost / maxLeads) * 100, b.lost > 0 ? 6 : 0);
              const isSelected = activeBucket?.key === b.key;

              return (
                <button
                  key={b.key}
                  type="button"
                  role="listitem"
                  aria-label={`${b.label}: ${num(b.leads)} leads, ${num(b.contacted)} contacted, ${num(b.won)} won, ${num(b.lost)} lost`}
                  onMouseEnter={() => {
                    setActiveKey(b.key);
                  }}
                  onFocus={() => {
                    setActiveKey(b.key);
                  }}
                  onClick={() => {
                    setActiveKey(b.key);
                  }}
                  className={`group flex min-w-7 flex-1 flex-col items-center gap-1.5 rounded-lg px-1 py-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-brand-600 ${
                    isSelected ? 'bg-brand-50/70' : 'hover:bg-gray-50'
                  }`}
                >
                  <div className="flex h-32 w-full items-end justify-center gap-0.5">
                    <span
                      className="w-2 rounded-t bg-brand-500 transition-[height]"
                      style={{ height: `${String(leadsPct)}%` }}
                    />
                    <span
                      className="w-1.5 rounded-t bg-status-won transition-[height]"
                      style={{ height: `${String(wonPct)}%` }}
                    />
                    <span
                      className="w-1.5 rounded-t bg-status-lost transition-[height]"
                      style={{ height: `${String(lostPct)}%` }}
                    />
                  </div>
                  <span className="truncate text-[10px] font-medium text-gray-600">{b.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </Panel>
  );
}

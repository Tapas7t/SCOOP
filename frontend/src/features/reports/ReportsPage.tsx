import { useState } from 'react';
import { DownloadIcon } from '../../components/icons';
import { Button } from '../../components/ui/Button';
import { ErrorState } from '../../components/ui/EmptyState';
import { PageHeader, Panel } from '../../components/ui/Panel';
import { Segment, SegmentedControl } from '../../components/ui/SegmentedControl';
import { SelectField } from '../../components/ui/SelectField';
import { useToast } from '../../components/ui/toastContext';
import { toApiError } from '../../lib/api/errors';
import { PipelinePanel, ReportSkeleton, SummaryStrip } from '../dashboard/ReportParts';
import {
  downloadReportCsv,
  type ReportExportKind,
  toSummaryView,
  usePeriodDetail,
  useReportTrends,
} from './api';
import {
  AgentPerformancePanel,
  SlaAndLostPanel,
  SourcePerformancePanel,
} from './PerformancePanels';
import { MONTH_OPTIONS, useReportPeriod, yearOptions } from './period';
import { TrendChartPanel } from './TrendChartPanel';

export function ReportsPage() {
  const toast = useToast();

  const { state: period, setMode, setYear, setMonth, setAgentId } = useReportPeriod();
  const [exportKind, setExportKind] = useState<ReportExportKind>('agents');
  const [exporting, setExporting] = useState(false);

  const detail = usePeriodDetail(period.periodKey, period.agentId || undefined);
  const trends = useReportTrends(period.mode, period.range, period.agentId || undefined);
  const data = detail.data;
  const summaryView = data ? toSummaryView(data, period.range) : null;

  const years = yearOptions();

  const handleExport = async () => {
    if (!data || exporting) return;
    setExporting(true);
    try {
      await downloadReportCsv({
        report: exportKind,
        mode: period.mode,
        periodKey: period.periodKey,
        agentId: period.agentId || undefined,
      });
      toast({
        title: 'Report exported',
        body: `${period.periodLabel} CSV download started.`,
      });
    } catch (error) {
      toast({
        title: 'Export failed',
        body: toApiError(error).message,
        tone: 'warning',
      });
    } finally {
      setExporting(false);
    }
  };

  return (
    <section className="space-y-6">
      <PageHeader
        title="Reports"
        description={`${period.periodLabel} (${period.range.from} to ${period.range.to})${data?.partial ? ' · Partial period (in progress)' : ''} · Monthly and yearly lead performance.`}
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            <SegmentedControl label="Report granularity">
              <Segment
                pressed={period.mode === 'monthly'}
                onClick={() => {
                  setMode('monthly');
                }}
              >
                Monthly
              </Segment>
              <Segment
                pressed={period.mode === 'yearly'}
                onClick={() => {
                  setMode('yearly');
                }}
              >
                Yearly
              </Segment>
            </SegmentedControl>

            {period.mode === 'monthly' && (
              <SelectField
                label="Month"
                hideLabel
                value={String(period.month)}
                onChange={(e) => {
                  setMonth(Number(e.target.value));
                }}
                className="w-36"
              >
                {MONTH_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </SelectField>
            )}

            <SelectField
              label="Year"
              hideLabel
              value={String(period.year)}
              onChange={(e) => {
                setYear(Number(e.target.value));
              }}
              className="w-28"
            >
              {years.map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))}
            </SelectField>

            {data && data.agents.length > 0 && (
              <SelectField
                label="Filter by agent"
                hideLabel
                value={period.agentId}
                onChange={(e) => {
                  setAgentId(e.target.value);
                }}
                className="w-44"
              >
                <option value="">All agents</option>
                {data.agents
                  .filter((a) => a.agentId !== null)
                  .map((a) => (
                    <option key={a.agentId ?? a.name} value={a.agentId ?? ''}>
                      {a.name}
                    </option>
                  ))}
              </SelectField>
            )}

            <SelectField
              label="CSV report type"
              hideLabel
              value={exportKind}
              onChange={(e) => {
                setExportKind(e.target.value as ReportExportKind);
              }}
              className="w-36"
            >
              <option value="agents">Agents CSV</option>
              <option value="sources">Sources CSV</option>
              <option value="lostReasons">Lost reasons CSV</option>
              <option value="periods">Periods CSV</option>
            </SelectField>

            <Button
              variant="secondary"
              disabled={!data || detail.isFetching || exporting}
              onClick={() => void handleExport()}
            >
              <DownloadIcon className="size-4" />
              {exporting ? 'Exporting…' : 'Export CSV'}
            </Button>
          </div>
        }
      />

      {!data || !summaryView ? (
        detail.isError ? (
          <Panel>
            <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
          </Panel>
        ) : (
          <ReportSkeleton />
        )
      ) : (
        <div
          className={`space-y-6 transition-opacity ${detail.isPlaceholderData ? 'opacity-60' : ''}`}
          aria-busy={detail.isFetching}
        >
          <SummaryStrip
            data={summaryView}
            range={period.range}
            currency={data.currency.code}
            agent={period.agentId || undefined}
          />

          <TrendChartPanel
            mode={period.mode}
            periodLabel={period.periodLabel}
            trends={trends.data}
            isLoading={trends.isLoading}
            isError={trends.isError}
            error={trends.error}
            onRetry={() => void trends.refetch()}
          />

          <PipelinePanel
            data={summaryView}
            range={period.range}
            agent={period.agentId || undefined}
          />

          <AgentPerformancePanel
            agents={data.agents}
            range={period.range}
            currency={data.currency.code}
            showDealValue={data.dealValue.enabled}
          />

          <SourcePerformancePanel
            data={data}
            range={period.range}
            agentId={period.agentId || undefined}
          />

          <SlaAndLostPanel
            data={data}
            range={period.range}
            periodLabel={period.periodLabel}
            agentId={period.agentId || undefined}
          />
        </div>
      )}
    </section>
  );
}

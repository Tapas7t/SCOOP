import { DownloadIcon } from '../../components/icons';
import { Button } from '../../components/ui/Button';
import { ErrorState } from '../../components/ui/EmptyState';
import { PageHeader, Panel } from '../../components/ui/Panel';
import { Segment, SegmentedControl } from '../../components/ui/SegmentedControl';
import { SelectField } from '../../components/ui/SelectField';
import { useToast } from '../../components/ui/toastContext';
import { useAuth } from '../auth/authContext';
import { useDealValue } from '../auth/useDealValue';
import { PipelinePanel, ReportSkeleton, SummaryStrip } from '../dashboard/ReportParts';
import { downloadReportCsv, useReportSummary, useReportTrends } from './api';
import {
  AgentPerformancePanel,
  SlaAndLostPanel,
  SourcePerformancePanel,
} from './PerformancePanels';
import { MONTH_OPTIONS, useReportPeriod, yearOptions } from './period';
import { TrendChartPanel } from './TrendChartPanel';

export function ReportsPage() {
  const { state: authState } = useAuth();
  const currency = authState.status === 'authenticated' ? authState.user.tenant.currency : 'INR';
  const dealValue = useDealValue();
  const toast = useToast();

  const { state: period, setMode, setYear, setMonth, setAgentId } = useReportPeriod();
  const summary = useReportSummary(period.range, period.agentId || undefined);
  const trends = useReportTrends(period.mode, period.range, period.agentId || undefined);
  const data = summary.data;

  const years = yearOptions();

  const handleExport = () => {
    if (!data) return;
    try {
      downloadReportCsv(data, {
        mode: period.mode,
        periodLabel: period.periodLabel,
        currency,
        showDealValue: dealValue.enabled,
        trends: trends.data?.buckets,
      });
      toast({
        title: 'Report exported',
        body: `${period.periodLabel} CSV download started.`,
      });
    } catch {
      toast({
        title: 'Export failed',
        body: 'Could not generate the report CSV.',
        tone: 'warning',
      });
    }
  };

  return (
    <section className="space-y-6">
      <PageHeader
        title="Reports"
        description={`${period.periodLabel} (${period.range.from} to ${period.range.to}) · Monthly and yearly lead performance.`}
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

            <Button
              variant="secondary"
              disabled={!data || summary.isFetching}
              onClick={handleExport}
            >
              <DownloadIcon className="size-4" />
              Export CSV
            </Button>
          </div>
        }
      />

      {!data ? (
        summary.isError ? (
          <Panel>
            <ErrorState error={summary.error} onRetry={() => void summary.refetch()} />
          </Panel>
        ) : (
          <ReportSkeleton />
        )
      ) : (
        <div
          className={`space-y-6 transition-opacity ${summary.isPlaceholderData ? 'opacity-60' : ''}`}
          aria-busy={summary.isFetching}
        >
          <SummaryStrip
            data={data}
            range={period.range}
            currency={currency}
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

          <PipelinePanel data={data} range={period.range} agent={period.agentId || undefined} />

          <AgentPerformancePanel agents={data.agents} range={period.range} />

          <SourcePerformancePanel
            data={data}
            range={period.range}
            agentId={period.agentId || undefined}
          />

          <SlaAndLostPanel data={data} range={period.range} agentId={period.agentId || undefined} />
        </div>
      )}
    </section>
  );
}

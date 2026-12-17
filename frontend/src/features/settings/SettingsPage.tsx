import { ErrorState } from '../../components/ui/EmptyState';
import { PageHeader, Panel } from '../../components/ui/Panel';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import { LeadCapCard } from '../team/LeadCapCard';
import { useSettings } from './api';
import { RulesPanel } from './RulesPanel';

/** Business settings (PRD §4.10). Rules and distribution now; lists come in a later phase. */
export function SettingsPage() {
  const settings = useSettings();
  const data = settings.data;
  return (
    <section className="space-y-6">
      <PageHeader title="Settings" description="How leads move through your team." />
      {!data ? (
        settings.isError ? (
          <Panel>
            <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />
          </Panel>
        ) : (
          <SkeletonBlock label="Loading settings" rows={6} />
        )
      ) : (
        <>
          <RulesPanel rules={data.rules} timezone={data.timezone} />
          <div className="space-y-2">
            <h2 className="text-base font-semibold text-gray-900">Distribution</h2>
            <LeadCapCard />
          </div>
        </>
      )}
    </section>
  );
}

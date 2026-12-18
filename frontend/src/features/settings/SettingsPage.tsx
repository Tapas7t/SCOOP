import { useSearchParams } from 'react-router';
import { ErrorState } from '../../components/ui/EmptyState';
import { PageHeader, Panel } from '../../components/ui/Panel';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import { Tabs } from '../../components/ui/Tabs';
import { LeadCapCard } from '../team/LeadCapCard';
import { useSettings } from './api';
import { DangerZone } from './DangerZone';
import { DealValuePanel } from './DealValuePanel';
import { GeneralPanel } from './GeneralPanel';
import { ListsPanel } from './ListsPanel';
import { RulesPanel } from './RulesPanel';
import { BuildingIcon, ListIcon, ReassignIcon, WarningIcon } from '../../components/icons';

type Tab = 'general' | 'lists' | 'rules' | 'danger';
type TabDef = Parameters<typeof Tabs<Tab>>[0]['tabs'][number];

const TABS: TabDef[] = [
  { id: 'general', label: 'General', icon: BuildingIcon },
  { id: 'lists', label: 'Lists', icon: ListIcon },
  { id: 'rules', label: 'Distribution and rules', shortLabel: 'Rules', icon: ReassignIcon },
  { id: 'danger', label: 'Danger zone', shortLabel: 'Delete', icon: WarningIcon },
];

/** Business settings (PRD §4.10, SET-1..SET-4), one tab per area; the tab is in the URL. */
export function SettingsPage() {
  const settings = useSettings();
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab');
  const tab: Tab = TABS.some((t) => t.id === requested) ? (requested as Tab) : 'general';
  const data = settings.data;
  return (
    <section className="space-y-6">
      <PageHeader title="Settings" description="How your business and team work in Scoop." />
      <Tabs
        label="Settings sections"
        tabs={TABS}
        value={tab}
        onChange={(id) => {
          setParams(id === 'general' ? {} : { tab: id }, { replace: true });
        }}
      />
      <div role="tabpanel" aria-label={TABS.find((t) => t.id === tab)?.label}>
        {!data ? (
          settings.isError ? (
            <Panel>
              <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />
            </Panel>
          ) : (
            <SkeletonBlock label="Loading settings" rows={6} />
          )
        ) : tab === 'general' ? (
          <div className="space-y-6">
            <GeneralPanel settings={data} />
            <DealValuePanel settings={data} />
          </div>
        ) : tab === 'lists' ? (
          <ListsPanel settings={data} />
        ) : tab === 'rules' ? (
          <div className="space-y-6">
            <RulesPanel rules={data.rules} timezone={data.timezone} />
            <div className="space-y-2">
              <h2 className="text-base font-semibold text-gray-900">Distribution</h2>
              <LeadCapCard />
            </div>
          </div>
        ) : (
          <DangerZone businessName={data.name} />
        )}
      </div>
    </section>
  );
}

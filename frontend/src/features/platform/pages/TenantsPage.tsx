import { CreateTenantForm } from '../components/CreateTenantForm';
import { PendingSignups } from '../components/PendingSignups';
import { SignupModeCard } from '../components/SignupModeCard';
import { TenantList } from '../components/TenantList';

export function TenantsPage() {
  // The form comes first so a phone shows it above a long business list; on wide screens the
  // grid puts it in the right-hand column.
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
      <div className="space-y-6 lg:col-start-2 lg:row-start-1">
        <SignupModeCard />
        <CreateTenantForm />
      </div>
      <div className="space-y-8 lg:col-start-1 lg:row-start-1">
        <PendingSignups />
        <TenantList />
      </div>
    </div>
  );
}

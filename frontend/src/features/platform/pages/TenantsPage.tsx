import { CreateTenantForm } from '../components/CreateTenantForm';
import { TenantList } from '../components/TenantList';

export function TenantsPage() {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
      <TenantList />
      <CreateTenantForm />
    </div>
  );
}

import { CreateTenantForm } from '../components/CreateTenantForm';
import { TenantList } from '../components/TenantList';

export function TenantsPage() {
  // The form comes first so a phone shows it above a long business list; on wide screens the
  // grid puts it in the right-hand column.
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
      <div className="lg:col-start-2 lg:row-start-1">
        <CreateTenantForm />
      </div>
      <div className="lg:col-start-1 lg:row-start-1">
        <TenantList />
      </div>
    </div>
  );
}

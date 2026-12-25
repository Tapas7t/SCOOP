// Signed-in pages of a public demo business (C8): a reminder that it's shared and reset.
import { Info } from 'lucide-react';
import { useAuth } from '../features/auth/authContext';

export function DemoNotice({ className = '' }: { className?: string }) {
  const { state } = useAuth();
  if (state.status !== 'authenticated' || state.user.tenant.demo !== true) return null;
  return (
    <p
      className={`flex items-start gap-2 rounded-lg border border-brand-100 bg-brand-50 px-3 py-2 text-sm text-gray-700 ${className}`}
    >
      <Info className="mt-0.5 size-4 shrink-0 text-brand-600" aria-hidden="true" />
      <span>
        <span className="font-semibold text-gray-900">Demo business.</span> Anyone can sign in here
        and the data resets every night. Don’t enter real customer details.
      </span>
    </p>
  );
}

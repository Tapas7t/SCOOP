import type { ReactNode } from 'react';
import ShinyText from '../../components/bits/ShinyText';
import { Logo } from '../../components/Logo';

/** Centered card layout for the signed-out screens. */
export function AuthCard({
  title,
  subtitle,
  children,
  footer,
  wide = false,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  /** Wider card for longer forms (business signup). */
  wide?: boolean;
}) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center auth-backdrop px-4 py-10">
      <Logo variant="stacked" height={104} className="mb-8" />
      <div
        className={`w-full ${wide ? 'max-w-xl' : 'max-w-sm'} rounded-xl border border-gray-200 bg-white p-6 shadow-panel sm:p-8`}
      >
        <h1 className="text-2xl font-bold tracking-tight">
          <ShinyText text={title} color="#161c2e" shineColor="#2240ae" trigger="view" speed={1.6} />
        </h1>
        {subtitle && <p className="mt-1 text-sm text-gray-600">{subtitle}</p>}
        <div className="mt-6">{children}</div>
      </div>
      {footer && <div className="mt-6 text-sm text-gray-600">{footer}</div>}
    </main>
  );
}

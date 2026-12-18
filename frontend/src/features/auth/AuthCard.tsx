import type { ReactNode } from 'react';
import ShinyText from '../../components/bits/ShinyText';
import { Logo } from '../../components/Logo';

/** Thin lines with nodes, drawn faintly across the top of the brand panel. */
function Traces() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 500 110"
      fill="none"
      className="pointer-events-none absolute inset-x-0 top-0 w-full text-brand-300/70"
    >
      <g stroke="currentColor" strokeWidth="1.25">
        <path d="M0 47h98l34 34h70" />
        <path d="M98 47l34-34h44" />
        <path d="M312 72h46l22-22h120" />
        <path d="M358 72l22 22h120" />
        <path d="M312 98h46" />
      </g>
      <g fill="currentColor">
        <circle cx="98" cy="47" r="4.5" />
        <circle cx="176" cy="13" r="3.5" />
        <circle cx="202" cy="81" r="3.5" />
        <circle cx="312" cy="72" r="3.5" />
        <circle cx="380" cy="50" r="4.5" />
        <circle cx="312" cy="98" r="3.5" />
      </g>
    </svg>
  );
}

/**
 * Layout for the signed-out screens: one card, the Scoop name on a tinted panel at the left and
 * the form at the right. Phones get the logo above a plain form card.
 */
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
  /** Roomier form column for longer forms (business signup). */
  wide?: boolean;
}) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-linear-to-b from-brand-50 to-[#f6f8fe] px-4 py-10 sm:px-8 lg:py-16">
      <Logo variant="stacked" height={88} className="mb-8 lg:hidden" />
      <div
        className={`grid w-full overflow-hidden rounded-2xl border border-gray-200/80 bg-white shadow-[0_24px_60px_-28px_rgb(34_64_174/0.28)] lg:grid-cols-2 ${
          wide ? 'max-w-sm sm:max-w-xl lg:max-w-6xl' : 'max-w-sm sm:max-w-lg lg:max-w-5xl'
        }`}
      >
        <aside className="relative hidden overflow-hidden bg-brand-50/70 lg:block">
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-[radial-gradient(circle,rgb(34_64_174/0.14)_1px,transparent_1.5px)] bg-size-[18px_18px] mask-[linear-gradient(200deg,black,transparent_55%)]"
          />
          <Traces />
          <div
            className={`relative flex flex-col px-12 ${
              wide ? 'sticky top-0 py-36' : 'h-full justify-center py-24'
            }`}
          >
            <div className="flex items-center gap-4">
              <Logo variant="mark" height={96} decorative />
              <p className="text-7xl font-bold tracking-tight text-brand-600 xl:text-8xl">Scoop</p>
            </div>
            <p className="mt-10 text-[1.6rem]/tight font-semibold tracking-tight text-gray-900">
              Every lead, followed up on time.
            </p>
            <p className="mt-4 max-w-md text-lg/relaxed text-gray-600">
              Enquiries from every source land in one list, get shared out to your team, and come
              back with a reminder before anyone forgets to call.
            </p>
          </div>
        </aside>

        <div className="flex flex-col justify-center p-6 sm:p-10 lg:px-14 lg:py-16">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            <ShinyText
              text={title}
              color="#161c2e"
              shineColor="#2240ae"
              trigger="view"
              speed={1.6}
            />
          </h1>
          {subtitle && <p className="mt-2 text-base text-gray-500">{subtitle}</p>}
          <div className="mt-8">{children}</div>
          {footer && <div className="mt-8 text-center text-base text-gray-600">{footer}</div>}
        </div>
      </div>
    </main>
  );
}

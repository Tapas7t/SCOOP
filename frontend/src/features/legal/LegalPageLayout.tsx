import '../landing/landing.css';
import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, NavLink } from 'react-router';
import { Logo } from '../../components/Logo';
import { CookieConsentBanner } from './CookieConsentBanner';
import { openCookiePreferences } from './cookieConsent';

export interface LegalSectionItem {
  id: string;
  title: string;
}

interface LegalPageLayoutProps {
  kicker: string;
  title: string;
  summary: string;
  lastUpdatedPlaceholder: string;
  sections: readonly LegalSectionItem[];
  children: ReactNode;
}

const LEGAL_NAV = [
  { to: '/terms', label: 'Terms of Service' },
  { to: '/refund-policy', label: 'Refund Policy' },
  { to: '/cookie-policy', label: 'Cookie Policy' },
] as const;

export function LegalPageLayout({
  kicker,
  title,
  summary,
  lastUpdatedPlaceholder,
  sections,
  children,
}: LegalPageLayoutProps) {
  return (
    <div className="scoop-editorial min-h-screen">
      <div className="scoop-grain fixed inset-0 z-0" aria-hidden="true" />

      <header className="sticky top-0 z-30 border-b border-[#14264B]/10 bg-[#F5F5F0]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-4">
            <Link to="/" className="flex items-center focus-visible:outline-[#2240AE]">
              <Logo variant="horizontal" height={24} />
            </Link>
            <span className="hidden h-4 w-px bg-[#14264B]/15 sm:inline-block" aria-hidden="true" />
            <Link
              to="/"
              className="hidden items-center gap-1.5 text-xs font-medium text-[#64728A] transition-colors hover:text-[#14264B] sm:inline-flex"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to Scoop
            </Link>
          </div>

          <nav aria-label="Legal documents" className="hidden items-center gap-5 md:flex">
            {LEGAL_NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `text-xs font-semibold tracking-[0.06em] transition-colors ${
                    isActive ? 'text-[#2240AE]' : 'text-[#64728A] hover:text-[#14264B]'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <Link
              to="/login"
              className="scoop-chamfer border border-[#14264B]/25 bg-white px-3.5 py-1.5 text-[11px] font-semibold tracking-[0.08em] text-[#14264B] uppercase transition-colors hover:border-[#2240AE] hover:text-[#2240AE]"
            >
              Sign in
            </Link>
            <Link
              to="/signup"
              className="scoop-chamfer scoop-lift hidden bg-[#14264B] px-3.5 py-1.5 text-[11px] font-semibold tracking-[0.08em] text-white uppercase hover:bg-[#2240AE] sm:inline-flex"
            >
              Create workspace
            </Link>
          </div>
        </div>
      </header>

      <main className="relative z-10 px-4 pt-12 pb-20 sm:px-6 sm:pt-16 sm:pb-24">
        <div className="mx-auto max-w-5xl">
          <div className="border-b border-[#14264B]/12 pb-8">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#14264B]/15 bg-white px-3 py-1 text-[10px] font-semibold tracking-[0.14em] text-[#14264B] uppercase">
              <span className="h-1.5 w-1.5 rounded-full bg-[#2240AE]" aria-hidden="true" />
              {kicker}
            </span>
            <h1 className="mt-4 text-3xl font-bold tracking-[-0.02em] text-[#14264B] sm:text-5xl">
              {title}
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#64728A] sm:text-base">
              {summary}
            </p>
            <p className="mt-4 text-xs font-medium text-[#64728A]">
              Effective / Last Updated:{' '}
              <span className="rounded bg-[#DCE8FA]/70 px-2 py-0.5 font-semibold text-[#14264B]">
                {lastUpdatedPlaceholder}
              </span>
            </p>
          </div>

          <div className="mt-10 grid gap-10 lg:grid-cols-[240px_1fr] lg:items-start">
            <aside aria-label="On this page" className="lg:sticky lg:top-24">
              <p className="text-[11px] font-semibold tracking-[0.12em] text-[#64728A] uppercase">
                Contents
              </p>
              <nav className="mt-3 space-y-1.5 border-l border-[#14264B]/12 pl-3">
                {sections.map((section, idx) => (
                  <a
                    key={section.id}
                    href={`#${section.id}`}
                    className="block py-0.5 text-xs leading-snug text-[#64728A] transition-colors hover:text-[#2240AE]"
                  >
                    {idx + 1}. {section.title}
                  </a>
                ))}
              </nav>
            </aside>

            <article className="space-y-8 rounded-2xl border border-[#14264B]/10 bg-white p-6 shadow-[0_14px_34px_-22px_rgba(20,38,75,0.22)] sm:p-10">
              {children}
            </article>
          </div>
        </div>
      </main>

      <footer className="relative z-10 border-t border-[#14264B]/10 bg-white px-4 py-10 sm:px-6">
        <div className="mx-auto flex max-w-5xl flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <Logo variant="horizontal" height={22} />
            <p className="mt-2 text-xs text-[#64728A]">
              Scoop Lead Management · © {new Date().getFullYear()} Scoop
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-5 text-xs text-[#64728A]">
            <Link to="/" className="hover:text-[#14264B]">
              Home
            </Link>
            <Link to="/terms" className="hover:text-[#14264B]">
              Terms of Service
            </Link>
            <Link to="/refund-policy" className="hover:text-[#14264B]">
              Refund Policy
            </Link>
            <Link to="/cookie-policy" className="hover:text-[#14264B]">
              Cookie Policy
            </Link>
            <button
              type="button"
              onClick={openCookiePreferences}
              className="font-medium text-[#2240AE] hover:text-[#14264B]"
            >
              Cookie preferences
            </button>
          </div>
        </div>
      </footer>

      <CookieConsentBanner />
    </div>
  );
}

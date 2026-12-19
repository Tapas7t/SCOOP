import './landing.css';
import { motion, useReducedMotion } from 'motion/react';
import { type PointerEvent, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router';
import { Logo } from '../../components/Logo';
import { FullPageSpinner } from '../../components/ui/Spinner';
import { useAuth } from '../auth/authContext';
import { homePathFor } from '../auth/types';
import { CookieConsentBanner } from '../legal/CookieConsentBanner';
import { openCookiePreferences } from '../legal/cookieConsent';
import { EditorialQuestion } from './EditorialQuestion';
import { FaqSection } from './FaqSection';
import { LandingNavbar } from './LandingNavbar';
import { ProblemAndRolesSection } from './ProblemAndRolesSection';
import { ZigZagShowcaseSection } from './ZigZagShowcaseSection';

const HERO_FEED = [
  {
    title: 'Vikram Desai marked Won · ₹14,27,777',
    meta: '2h ago · Facebook Ads · Rahul Verma',
    badge: 'Won',
    badgeClass: 'bg-status-won-soft text-status-won-text',
    initials: 'VD',
    avatarClass: 'bg-[#2240AE] text-white',
    photo:
      'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=160&auto=format&fit=crop&q=80',
  },
  {
    title: 'Pooja Kulkarni · Overdue alert triggered',
    meta: '5m SLA check · Walk-in · Imran Shaikh',
    badge: 'Overdue',
    badgeClass: 'bg-red-50 text-red-700',
    initials: 'PK',
    avatarClass: 'bg-[#14264B] text-[#AFC9FF]',
    photo:
      'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=160&auto=format&fit=crop&q=80',
  },
  {
    title: 'Sneha Iyer · WhatsApp follow-up logged',
    meta: 'Yesterday · Referral · Rahul Verma',
    badge: 'Contacted',
    badgeClass: 'bg-status-contacted-soft text-status-contacted-text',
    initials: 'SI',
    avatarClass: 'bg-[#DCE8FA] text-[#2240AE]',
    photo:
      'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=160&auto=format&fit=crop&q=80',
  },
] as const;

function LeadAvatar({
  photo,
  initials,
  avatarClass,
}: {
  photo: string;
  initials: string;
  avatarClass: string;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span
        className={`flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-bold tracking-tight ${avatarClass}`}
      >
        {initials}
      </span>
    );
  }
  return (
    <img
      src={photo}
      alt=""
      loading="eager"
      onError={() => {
        setFailed(true);
      }}
      className="size-9 shrink-0 rounded-full object-cover ring-1 ring-gray-200"
    />
  );
}

export function LandingPage() {
  const { state } = useAuth();
  const reducedMotion = useReducedMotion() ?? false;
  const wordmarkRef = useRef<HTMLDivElement>(null);

  const handleWordmarkMove = (e: PointerEvent<HTMLElement>) => {
    if (reducedMotion || !wordmarkRef.current) return;
    const rect = wordmarkRef.current.getBoundingClientRect();
    const x = `${String(((e.clientX - rect.left) / rect.width) * 100)}%`;
    const y = `${String(((e.clientY - rect.top) / rect.height) * 100)}%`;
    wordmarkRef.current.style.setProperty('--scoop-lx', x);
    wordmarkRef.current.style.setProperty('--scoop-ly', y);
  };

  if (state.status === 'loading') {
    return <FullPageSpinner label="Loading your session" />;
  }

  if (state.status === 'authenticated') {
    return <Navigate to={homePathFor(state.user.role)} replace />;
  }

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
    }
  };

  return (
    <div className="scoop-editorial font-sans">
      <div className="scoop-grain fixed inset-0 z-50" aria-hidden="true" />

      <LandingNavbar onNavigateSection={scrollToSection} />

      <main className="relative z-10">
        {/* SECTION 1: HERO (Ref: Image 1 — Centered editorial headline + 3 stacked cards over flowing SVG wave) */}
        <section className="relative overflow-hidden bg-[#F5F5F0] pt-28 pb-20 sm:pt-36 sm:pb-28">
          <div className="relative z-10 mx-auto max-w-5xl px-5 text-center sm:px-8">
            <span className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 py-1 text-[10px] font-semibold tracking-[0.14em] text-[#14264B] uppercase shadow-2xs">
              <span className="size-1.5 rounded-xs bg-[#2240AE]" aria-hidden="true" />
              Scoop · Lead operations
            </span>

            <div className="mx-auto mt-6 max-w-4xl">
              <EditorialQuestion
                as="h1"
                text="Turn incoming leads into tracked follow-ups"
                emphasis="tracked follow-ups"
                tone="light"
                reducedMotion={reducedMotion}
                immediate
                className="text-[2.35rem] leading-[1.1] font-extrabold tracking-[-0.03em] text-[#14264B] sm:text-5xl lg:text-[4.15rem]"
              />
            </div>

            <p className="mx-auto mt-5 max-w-[54ch] text-sm leading-relaxed text-[#64728A] sm:text-base">
              Import CSVs up to 50,000 rows, distribute leads round-robin or manually, and log Call
              and WhatsApp follow-ups from one clear workspace.
            </p>

            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Link
                to="/signup"
                className="scoop-chamfer scoop-lift bg-[#14264B] px-6 py-3 text-[11px] font-semibold tracking-[0.12em] text-white uppercase hover:bg-[#2240AE]"
              >
                Create workspace
              </Link>
              <Link
                to="/login"
                className="scoop-chamfer scoop-lift border border-[#14264B]/25 bg-white px-6 py-3 text-[11px] font-semibold tracking-[0.12em] text-[#14264B] uppercase hover:border-[#2240AE]"
              >
                Sign in
              </Link>
            </div>

            {/* 3 Stacked Live-Activity Sample Cards */}
            <motion.div
              initial={reducedMotion ? false : { y: 16 }}
              animate={{ y: 0 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="mx-auto mt-14 max-w-lg space-y-2.5 text-left"
            >
              {HERO_FEED.map((item, idx) => {
                const scaleClass =
                  idx === 0
                    ? 'scale-100 opacity-100 shadow-lg shadow-[#14264B]/8'
                    : idx === 1
                      ? 'mx-3 scale-[0.98] opacity-95 shadow-md shadow-[#14264B]/6'
                      : 'mx-6 scale-[0.96] opacity-90 shadow-sm shadow-[#14264B]/5';
                return (
                  <div
                    key={item.title}
                    className={`flex items-center justify-between gap-3 rounded-xl border border-gray-200/90 bg-white px-4 py-3.5 ${scaleClass}`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <LeadAvatar
                        photo={item.photo}
                        initials={item.initials}
                        avatarClass={item.avatarClass}
                      />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-[#14264B] sm:text-sm">
                          {item.title}
                        </p>
                        <p className="truncate text-[11px] text-[#64728A]">{item.meta}</p>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${item.badgeClass}`}
                    >
                      {item.badge}
                    </span>
                  </div>
                );
              })}
              <p className="pt-1 text-center text-[11px] text-[#64728A]">
                Sample lead activity preview · Reflects actual Scoop statuses &amp; 5-min SLA checks
              </p>
            </motion.div>
          </div>

          {/* Flowing SVG wave lines (matching Image 1 in Scoop blue) */}
          <svg
            aria-hidden="true"
            viewBox="0 0 1440 260"
            fill="none"
            className="pointer-events-none absolute inset-x-0 bottom-4 z-0 w-full opacity-55"
          >
            {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
              <path
                key={i}
                d={`M-40 ${String(170 + i * 7)} C 320 ${String(60 + i * 8)}, 680 ${String(250 - i * 5)}, 1040 ${String(150 + i * 4)} C 1220 ${String(105 + i * 3)}, 1340 ${String(65 + i * 4)}, 1480 ${String(40 + i * 5)}`}
                stroke="#2240AE"
                strokeOpacity={0.14 - i * 0.012}
                strokeWidth="1.15"
              />
            ))}
          </svg>
        </section>

        {/* SECTION 2 & 3: PROBLEM SPLIT (Real Agent UI) + 3-COLUMN CHAMFERED ROLES */}
        <ProblemAndRolesSection reducedMotion={reducedMotion} />

        {/* SECTION 4: ZIG-ZAG PRODUCT SHOWCASE (Interactive + Real Admin Dashboard Screenshot) */}
        <ZigZagShowcaseSection reducedMotion={reducedMotion} />

        {/* SECTION 5: FAQ ACCORDION */}
        <FaqSection />

        {/* SECTION 6: CLOSING CTA (Ref: Image 9 — clickable Get Started pill) */}
        <section className="relative bg-white py-20 text-center lg:py-24">
          <div className="mx-auto max-w-2xl px-5 sm:px-8">
            <Link
              to="/signup"
              className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 bg-[#F5F5F0] px-2.5 py-1 text-[10px] font-semibold tracking-[0.14em] text-[#14264B] uppercase transition-colors hover:border-[#2240AE] hover:text-[#2240AE]"
            >
              <span className="size-1.5 rounded-xs bg-[#2240AE]" aria-hidden="true" />
              Get started
            </Link>

            <h2 className="mt-4 text-3xl leading-[1.12] font-bold tracking-[-0.025em] text-[#14264B] sm:text-4xl">
              Manage leads <span className="italic font-medium">clearly</span> and track every
              follow-up.
            </h2>

            <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
              <Link
                to="/signup"
                className="scoop-chamfer scoop-lift bg-[#14264B] px-6 py-3 text-[11px] font-semibold tracking-[0.12em] text-white uppercase hover:bg-[#2240AE]"
              >
                Create workspace
              </Link>
              <Link
                to="/login"
                className="scoop-chamfer border border-[#14264B]/20 bg-white px-6 py-3 text-[11px] font-semibold tracking-[0.12em] text-[#14264B] uppercase hover:border-[#2240AE]"
              >
                Sign in
              </Link>
            </div>
          </div>
        </section>
      </main>

      {/* OVERSIZED WORDMARK FOOTER (Ref: Image 9 with Scoop blue lighting effect) */}
      <footer
        onPointerMove={handleWordmarkMove}
        className="relative z-10 overflow-hidden border-t border-gray-200 bg-white pt-10 pb-12"
      >
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <div ref={wordmarkRef} className="scoop-wordmark-wrap relative py-2">
            <div
              aria-hidden="true"
              className="scoop-wordmark-lit pointer-events-none relative select-none text-center text-[5.5rem] leading-none font-extrabold tracking-[-0.04em] sm:text-[9rem] lg:text-[12rem]"
            >
              Scoop
            </div>
          </div>

          <div className="mt-8 grid grid-cols-2 gap-8 border-t border-gray-200 pt-10 md:grid-cols-4">
            <div>
              <p className="text-xs font-bold text-[#14264B]">Product</p>
              <ul className="mt-3 space-y-2 text-xs text-[#64728A]">
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      scrollToSection('problem');
                    }}
                    className="hover:text-[#14264B]"
                  >
                    Overview
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      scrollToSection('workflow');
                    }}
                    className="hover:text-[#14264B]"
                  >
                    CSV Import
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      scrollToSection('workflow');
                    }}
                    className="hover:text-[#14264B]"
                  >
                    Analytics
                  </button>
                </li>
              </ul>
            </div>

            <div className="md:border-l md:border-gray-200 md:pl-6">
              <p className="text-xs font-bold text-[#14264B]">Workspaces</p>
              <ul className="mt-3 space-y-2 text-xs text-[#64728A]">
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      scrollToSection('roles');
                    }}
                    className="hover:text-[#14264B]"
                  >
                    Platform Owner
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      scrollToSection('roles');
                    }}
                    className="hover:text-[#14264B]"
                  >
                    Business Admin
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      scrollToSection('roles');
                    }}
                    className="hover:text-[#14264B]"
                  >
                    Sales Agent
                  </button>
                </li>
              </ul>
            </div>

            <div className="md:border-l md:border-gray-200 md:pl-6">
              <p className="text-xs font-bold text-[#14264B]">Resources</p>
              <ul className="mt-3 space-y-2 text-xs text-[#64728A]">
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      scrollToSection('faq');
                    }}
                    className="hover:text-[#14264B]"
                  >
                    FAQ
                  </button>
                </li>
                <li>
                  <Link to="/login" className="hover:text-[#14264B]">
                    Sign in
                  </Link>
                </li>
                <li>
                  <Link to="/signup" className="hover:text-[#14264B]">
                    Create workspace
                  </Link>
                </li>
              </ul>
            </div>

            <div className="md:border-l md:border-gray-200 md:pl-6">
              <Logo variant="horizontal" height={24} />
              <p className="mt-3 text-xs leading-relaxed text-[#64728A]">
                Web application for desktop and mobile sales teams.
              </p>
            </div>
          </div>

          <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-gray-200 pt-6 text-[11px] text-[#64728A]">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <span className="font-bold text-[#14264B]">Scoop Lead Management</span>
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
            <span>© {new Date().getFullYear()} Scoop</span>
          </div>
        </div>
      </footer>

      <CookieConsentBanner />
    </div>
  );
}

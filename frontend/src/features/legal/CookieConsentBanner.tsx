import { SlidersHorizontal, X } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router';
import {
  type CookieConsentState,
  readCookieConsent,
  subscribeCookieConsent,
  subscribeOpenCookiePreferences,
  writeCookieConsent,
} from './cookieConsent';

export function CookieConsentBanner() {
  const reduceMotion = useReducedMotion();
  const dialogTitleId = useId();
  const [consent, setConsent] = useState<CookieConsentState | null>(() => readCookieConsent());
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [functionalEnabled, setFunctionalEnabled] = useState<boolean>(
    () => readCookieConsent()?.categories.functional ?? false,
  );

  useEffect(() => {
    const unsubConsent = subscribeCookieConsent((next) => {
      setConsent(next);
      setFunctionalEnabled(next?.categories.functional ?? false);
    });
    const unsubOpen = subscribeOpenCookiePreferences(() => {
      const current = readCookieConsent();
      setFunctionalEnabled(current?.categories.functional ?? false);
      setPrefsOpen(true);
    });
    return () => {
      unsubConsent();
      unsubOpen();
    };
  }, []);

  useEffect(() => {
    if (!prefsOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPrefsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [prefsOpen]);

  const handleAcceptAll = () => {
    const next = writeCookieConsent('accepted', true);
    setConsent(next);
    setFunctionalEnabled(true);
    setPrefsOpen(false);
  };

  const handleRejectNonEssential = () => {
    const next = writeCookieConsent('rejected', false);
    setConsent(next);
    setFunctionalEnabled(false);
    setPrefsOpen(false);
  };

  const handleSavePreferences = () => {
    const next = writeCookieConsent('custom', functionalEnabled);
    setConsent(next);
    setPrefsOpen(false);
  };

  const showBanner = consent === null && !prefsOpen;

  return (
    <>
      {showBanner && (
        <motion.aside
          role="region"
          aria-label="Cookie consent"
          initial={reduceMotion ? false : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-x-0 bottom-0 z-40 px-3 pb-3 sm:px-5 sm:pb-4"
        >
          <div className="mx-auto flex max-w-4xl flex-col gap-2.5 rounded-xl border border-[#14264B]/15 bg-white/95 px-3.5 py-2.5 shadow-[0_14px_32px_-14px_rgba(20,38,75,0.2)] backdrop-blur-md sm:px-4 sm:py-3 lg:flex-row lg:items-center lg:justify-between lg:gap-4">
            <p className="text-xs leading-snug text-[#18243A]">
              <span className="font-semibold text-[#14264B]">Cookie notice:</span> Scoop uses
              strictly necessary session cookies for sign-in and optional functional browser storage
              for interface preferences (no analytics or advertising cookies).{' '}
              <Link
                to="/cookie-policy"
                className="font-semibold text-[#2240AE] underline underline-offset-2 hover:text-[#14264B]"
              >
                Cookie Policy
              </Link>
            </p>

            <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
              <button
                type="button"
                onClick={() => {
                  setFunctionalEnabled(false);
                  setPrefsOpen(true);
                }}
                className="inline-flex items-center gap-1 rounded border border-[#14264B]/20 bg-[#F5F5F0] px-2.5 py-1.5 text-[10px] font-semibold tracking-[0.08em] text-[#14264B] uppercase transition-colors hover:border-[#2240AE] hover:text-[#2240AE]"
              >
                <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
                Customize Preferences
              </button>
              <button
                type="button"
                onClick={handleRejectNonEssential}
                className="scoop-chamfer border border-[#14264B]/25 bg-white px-3 py-1.5 text-[10px] font-semibold tracking-[0.08em] text-[#14264B] uppercase transition-colors hover:border-[#2240AE] hover:text-[#2240AE]"
              >
                Reject Non-Essential
              </button>
              <button
                type="button"
                onClick={handleAcceptAll}
                className="scoop-chamfer scoop-lift bg-[#14264B] px-3 py-1.5 text-[10px] font-semibold tracking-[0.08em] text-white uppercase hover:bg-[#2240AE]"
              >
                Accept All
              </button>
            </div>
          </div>
        </motion.aside>
      )}

      {prefsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#14264B]/45 p-4 backdrop-blur-[2px] sm:items-center"
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={dialogTitleId}
            className="w-full max-w-lg rounded-xl border border-[#14264B]/15 bg-white p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[11px] font-semibold tracking-[0.14em] text-[#2240AE] uppercase">
                  Privacy &amp; Cookies
                </p>
                <h2 id={dialogTitleId} className="mt-1 text-xl font-bold text-[#14264B]">
                  Customize Cookie Preferences
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close cookie preferences without saving"
                onClick={() => {
                  setPrefsOpen(false);
                }}
                className="rounded-lg p-1.5 text-[#64728A] transition-colors hover:bg-[#F5F5F0] hover:text-[#14264B]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <p className="mt-2 text-xs leading-relaxed text-[#64728A]">
              Manage which cookie and browser storage categories Scoop may use. Closing this window
              without saving keeps your current preference unchanged. Read our{' '}
              <Link
                to="/cookie-policy"
                onClick={() => {
                  setPrefsOpen(false);
                }}
                className="font-semibold text-[#2240AE] underline underline-offset-2"
              >
                Cookie Policy
              </Link>
              .
            </p>

            <div className="mt-5 space-y-3">
              <div className="rounded-lg border border-[#14264B]/12 bg-[#F5F5F0]/80 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-[#14264B]">Strictly Necessary</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-[#64728A]">
                      Required for authentication sessions (<code>scoop_rt</code> refresh cookie)
                      and in-tab navigation state. Cannot be disabled.
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-[#DCE8FA] px-2.5 py-1 text-[10px] font-semibold tracking-[0.08em] text-[#2240AE] uppercase">
                    Always active
                  </span>
                </div>
              </div>

              <div className="rounded-lg border border-[#14264B]/12 bg-white p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <label
                      htmlFor="scoop-functional-cookies"
                      className="text-sm font-semibold text-[#14264B]"
                    >
                      Functional
                    </label>
                    <p className="mt-0.5 text-xs leading-relaxed text-[#64728A]">
                      Optional browser storage for remembering interface preferences such as sidebar
                      layout state and your cookie choice.
                    </p>
                  </div>
                  <button
                    id="scoop-functional-cookies"
                    type="button"
                    role="switch"
                    aria-checked={functionalEnabled}
                    onClick={() => {
                      setFunctionalEnabled((prev) => !prev);
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2240AE] ${
                      functionalEnabled
                        ? 'border-[#2240AE] bg-[#2240AE]'
                        : 'border-[#14264B]/20 bg-[#E5E8EE]'
                    }`}
                  >
                    <span className="sr-only">Toggle functional cookies</span>
                    <span
                      aria-hidden="true"
                      className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                        functionalEnabled ? 'translate-x-5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5 border-t border-[#14264B]/10 pt-4">
              <button
                type="button"
                onClick={handleRejectNonEssential}
                className="scoop-chamfer border border-[#14264B]/25 bg-white px-4 py-2 text-[11px] font-semibold tracking-[0.08em] text-[#14264B] uppercase transition-colors hover:border-[#2240AE] hover:text-[#2240AE]"
              >
                Reject Non-Essential
              </button>
              <button
                type="button"
                onClick={handleSavePreferences}
                className="scoop-chamfer scoop-lift bg-[#14264B] px-4 py-2 text-[11px] font-semibold tracking-[0.08em] text-white uppercase hover:bg-[#2240AE]"
              >
                Save Preferences
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

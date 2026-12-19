import { useEffect, useState } from 'react';
import { LegalPageLayout, type LegalSectionItem } from './LegalPageLayout';
import {
  type CookieConsentState,
  openCookiePreferences,
  readCookieConsent,
  subscribeCookieConsent,
} from './cookieConsent';

const SECTIONS: readonly LegalSectionItem[] = [
  { id: 'what-are-cookies', title: 'What cookies and browser storage are' },
  { id: 'why-scoop-uses', title: 'Why SCOOP uses cookies' },
  { id: 'essential', title: 'Essential authentication and session cookies' },
  { id: 'functional', title: 'Functional browser storage' },
  { id: 'analytics', title: 'Analytics and performance cookies' },
  { id: 'third-party', title: 'Third-party cookies' },
  { id: 'retention', title: 'Cookie and storage retention' },
  { id: 'manage', title: 'How to manage your preferences' },
  { id: 'contact', title: 'Contact information' },
];

export function CookiePolicyPage() {
  const [currentConsent, setCurrentConsent] = useState<CookieConsentState | null>(() =>
    readCookieConsent(),
  );

  useEffect(() => subscribeCookieConsent(setCurrentConsent), []);

  return (
    <LegalPageLayout
      kicker="Privacy & Cookies"
      title="Cookie Policy"
      summary="An accurate breakdown of the cookies and browser storage actually used by the SCOOP web application and public website."
      lastUpdatedPlaceholder="To be confirmed by Scoop owner"
      sections={SECTIONS}
    >
      <section id="what-are-cookies" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">
          1. What cookies and browser storage are
        </h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          Cookies are small text files stored by your browser when you visit a website or web
          application. Modern web apps may also use browser storage (<code>localStorage</code> and{' '}
          <code>sessionStorage</code>) to keep temporary navigation state or remember interface
          preferences.
        </p>
      </section>

      <section id="why-scoop-uses" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">2. Why SCOOP uses cookies</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          SCOOP uses cookies strictly to keep authenticated user sessions secure and uses minimal
          browser storage for in-tab navigation and optional interface preferences. SCOOP does not
          use cookies for advertising, cross-site tracking, or behavioural profiling.
        </p>
      </section>

      <section id="essential" className="scroll-mt-24 space-y-3">
        <h2 className="text-lg font-bold text-[#14264B]">
          3. Essential authentication and session cookies
        </h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          These items are strictly necessary for SCOOP authentication and core navigation and cannot
          be turned off in the application:
        </p>
        <div className="overflow-x-auto rounded-lg border border-[#14264B]/12">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-[#F5F5F0] text-[#14264B]">
              <tr>
                <th className="px-3.5 py-2.5 font-semibold">Name / Mechanism</th>
                <th className="px-3.5 py-2.5 font-semibold">Purpose</th>
                <th className="px-3.5 py-2.5 font-semibold">Attributes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#14264B]/10 text-[#18243A]">
              <tr>
                <td className="px-3.5 py-2.5 font-mono font-semibold">scoop_rt</td>
                <td className="px-3.5 py-2.5">
                  Rotating refresh token cookie for authenticated Business Admin and Agent sessions.
                </td>
                <td className="px-3.5 py-2.5">
                  HttpOnly, SameSite=Strict, Secure in production, Path=/api/v1/auth
                </td>
              </tr>
              <tr>
                <td className="px-3.5 py-2.5 font-mono font-semibold">sessionStorage (backNav)</td>
                <td className="px-3.5 py-2.5">
                  Preserves in-tab back-navigation state and active filters across workspace pages.
                </td>
                <td className="px-3.5 py-2.5">Session-scoped, cleared when tab closes</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="text-xs leading-relaxed text-[#64728A]">
          Short-lived access tokens are held in JavaScript memory only and are never stored in{' '}
          <code>localStorage</code> or <code>sessionStorage</code>.
        </p>
      </section>

      <section id="functional" className="scroll-mt-24 space-y-3">
        <h2 className="text-lg font-bold text-[#14264B]">4. Functional browser storage</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          Functional storage remembers optional interface choices and your cookie consent decision:
        </p>
        <div className="overflow-x-auto rounded-lg border border-[#14264B]/12">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-[#F5F5F0] text-[#14264B]">
              <tr>
                <th className="px-3.5 py-2.5 font-semibold">Storage Key</th>
                <th className="px-3.5 py-2.5 font-semibold">Purpose</th>
                <th className="px-3.5 py-2.5 font-semibold">Scope</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#14264B]/10 text-[#18243A]">
              <tr>
                <td className="px-3.5 py-2.5 font-mono font-semibold">scoop_cookie_consent</td>
                <td className="px-3.5 py-2.5">
                  Records your cookie consent choice after you accept, reject, or save preferences.
                </td>
                <td className="px-3.5 py-2.5">localStorage (only written after consent action)</td>
              </tr>
              <tr>
                <td className="px-3.5 py-2.5 font-mono font-semibold">scoop.sidebar.collapsed</td>
                <td className="px-3.5 py-2.5">
                  Remembers whether the workspace admin sidebar is collapsed or expanded.
                </td>
                <td className="px-3.5 py-2.5">localStorage (workspace UI preference)</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="analytics" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">5. Analytics and performance cookies</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          SCOOP does <strong>not</strong> currently use analytics, performance-tracking, or
          advertising cookies on the public website or inside the web application. If analytics
          cookies are introduced in the future, this Cookie Policy and the cookie consent banner
          will be updated before activation.
        </p>
      </section>

      <section id="third-party" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">6. Third-party cookies</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          SCOOP does not embed third-party advertising networks or social tracking pixels. On the
          public landing page, sample portrait avatars are loaded as standard image requests from
          Unsplash (<code>images.unsplash.com</code>) without tracking scripts.
        </p>
      </section>

      <section id="retention" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">7. Cookie and storage retention</h2>
        <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-[#18243A]">
          <li>
            <strong>
              Authentication refresh cookie (<code>scoop_rt</code>):
            </strong>{' '}
            Retained for the configured session refresh lifetime and cleared on explicit sign-out or
            token revocation.
          </li>
          <li>
            <strong>
              Session storage (<code>backNav</code>):
            </strong>{' '}
            Automatically cleared when you close the browser tab or window.
          </li>
          <li>
            <strong>Local storage preferences:</strong> Retained in your browser until you clear
            site data or update your preferences.
          </li>
        </ul>
      </section>

      <section id="manage" className="scroll-mt-24 space-y-3">
        <h2 className="text-lg font-bold text-[#14264B]">8. How to manage your preferences</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          You can change or withdraw your cookie preferences at any time using the button below or
          from the footer on any public page. You can also block or delete cookies through your
          browser settings; note that blocking strictly necessary cookies will prevent signing in to
          a SCOOP workspace.
        </p>
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[#14264B]/12 bg-[#F5F5F0]/70 p-4">
          <button
            type="button"
            onClick={openCookiePreferences}
            className="scoop-chamfer scoop-lift bg-[#14264B] px-4 py-2 text-[11px] font-semibold tracking-[0.08em] text-white uppercase hover:bg-[#2240AE]"
          >
            Manage Cookie Preferences
          </button>
          <span className="text-xs text-[#64728A]">
            Current status:{' '}
            <strong className="text-[#14264B]">
              {currentConsent
                ? `${currentConsent.decision} (Functional: ${currentConsent.categories.functional ? 'Enabled' : 'Disabled'})`
                : 'No preference saved yet'}
            </strong>
          </span>
        </div>
      </section>

      <section id="contact" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">9. Contact information</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          If you have questions about this Cookie Policy, contact{' '}
          <span className="inline rounded bg-[#DCE8FA]/70 px-1.5 py-0.5 text-xs font-semibold text-[#14264B]">
            [Placeholder: Privacy / Support Email Address]
          </span>{' '}
          at{' '}
          <span className="inline rounded bg-[#DCE8FA]/70 px-1.5 py-0.5 text-xs font-semibold text-[#14264B]">
            [Placeholder: Legal Entity Name &amp; Address]
          </span>
          .
        </p>
      </section>
    </LegalPageLayout>
  );
}

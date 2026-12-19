import { LegalPageLayout, type LegalSectionItem } from './LegalPageLayout';

const SECTIONS: readonly LegalSectionItem[] = [
  { id: 'acceptance', title: 'Introduction and acceptance of terms' },
  { id: 'service-description', title: 'Description of SCOOP' },
  { id: 'registration', title: 'Account registration and eligibility' },
  { id: 'business-responsibilities', title: 'Business account and user responsibilities' },
  { id: 'roles', title: 'Platform Owner, Business Admin, and Agent roles' },
  { id: 'security', title: 'Account security and password responsibility' },
  { id: 'acceptable-use', title: 'Acceptable use and prohibited activities' },
  { id: 'data-ownership', title: 'Customer data ownership and responsibility' },
  { id: 'availability', title: 'Service availability and maintenance' },
  { id: 'subscription', title: 'Subscription and payment terms' },
  { id: 'termination', title: 'Suspension and termination' },
  { id: 'intellectual-property', title: 'Intellectual property' },
  { id: 'liability', title: 'Limitation of liability' },
  { id: 'changes', title: 'Changes to the terms' },
  { id: 'contact', title: 'Contact information' },
];

function Placeholder({ text }: { text: string }) {
  return (
    <span className="inline rounded bg-[#DCE8FA]/70 px-1.5 py-0.5 text-xs font-semibold text-[#14264B]">
      [Placeholder: {text}]
    </span>
  );
}

export function TermsOfServicePage() {
  return (
    <LegalPageLayout
      kicker="Legal"
      title="Terms of Service"
      summary="These Terms of Service govern access to and use of the SCOOP lead management platform by businesses, administrators, and sales agents."
      lastUpdatedPlaceholder="To be confirmed by Scoop owner"
      sections={SECTIONS}
    >
      <section id="acceptance" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">
          1. Introduction and acceptance of terms
        </h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          By creating a workspace, signing in, or otherwise accessing SCOOP, you agree to be bound
          by these Terms of Service on behalf of yourself and, where applicable, the business entity
          you represent. These terms are offered by <Placeholder text="Legal Entity Name" />{' '}
          (&ldquo;SCOOP&rdquo;, &ldquo;we&rdquo;, or &ldquo;us&rdquo;). If you do not agree to these
          terms, you must not access or use the service.
        </p>
      </section>

      <section id="service-description" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">2. Description of SCOOP</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          SCOOP is a multi-tenant lead management SaaS platform designed for sales teams. Core
          capabilities include lead capture and CSV import with duplicate handling, manual and
          round-robin lead distribution, agent follow-up queues with call and WhatsApp action links,
          activity tracking, SLA monitoring, and business admin analytics.
        </p>
      </section>

      <section id="registration" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">
          3. Account registration and eligibility
        </h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          You must provide accurate, complete information when registering a business workspace or
          accepting a workspace invitation, and you must be legally capable of entering into a
          binding agreement under applicable law (<Placeholder text="Minimum age / jurisdiction" />
          ). Public business signups require email verification and may be subject to platform
          approval before workspace activation.
        </p>
      </section>

      <section id="business-responsibilities" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">
          4. Business account and user responsibilities
        </h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          Each business workspace operates as an isolated tenant. The subscribing business is
          responsible for all activity conducted under its workspace, including user invitations,
          role assignments, lead imports, follow-up communications, and compliance with applicable
          privacy, telemarketing, and messaging laws.
        </p>
      </section>

      <section id="roles" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">
          5. Platform Owner, Business Admin, and Agent roles
        </h2>
        <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-[#18243A]">
          <li>
            <strong>Platform Owner:</strong> Manages tenant provisioning, signup approvals, and
            platform-level administration in a console separated from tenant lead records.
          </li>
          <li>
            <strong>Business Admin:</strong> Manages workspace settings, team members, lead imports,
            distribution rules, SLA thresholds, and business analytics for their tenant.
          </li>
          <li>
            <strong>Sales Agent:</strong> Views and works assigned leads, logs call/WhatsApp
            follow-ups, updates lead statuses, and manages scheduled follow-up reminders.
          </li>
        </ul>
      </section>

      <section id="security" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">
          6. Account security and password responsibility
        </h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          Users are responsible for safeguarding their passwords, authenticator credentials, and
          active sessions. Temporary passwords issued during member onboarding must be changed on
          first login. You must notify us promptly if you suspect unauthorized access to your
          account or workspace.
        </p>
      </section>

      <section id="acceptable-use" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">
          7. Acceptable use and prohibited activities
        </h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          You agree not to: (a) access or attempt to access another tenant&rsquo;s data; (b)
          circumvent authentication, rate limits, or security controls; (c) upload malicious files,
          formulas, or unlawful personal data; (d) use SCOOP for unsolicited spam or illegal
          outreach; or (e) reverse-engineer, disrupt, or overload the platform.
        </p>
      </section>

      <section id="data-ownership" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">
          8. Customer data ownership and responsibility
        </h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          Your business retains ownership of all lead records, contact details, notes, and activity
          logs uploaded to or created within your workspace. You represent that you have a lawful
          basis to store and process those contact details in SCOOP.{' '}
          <Placeholder text="Data Processing Addendum / privacy contact details if applicable" />
        </p>
      </section>

      <section id="availability" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">
          9. Service availability and maintenance
        </h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          We aim to keep SCOOP reliable and accessible, but scheduled maintenance, updates, or
          third-party infrastructure events may cause temporary interruptions.{' '}
          <Placeholder text="Target uptime / SLA commitment, if any, to be confirmed by owner" />
        </p>
      </section>

      <section id="subscription" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">10. Subscription and payment terms</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          Commercial subscription plans, pricing, billing cycles, taxes, and payment processor
          details are not yet finalized in these terms.{' '}
          <Placeholder text="Pricing tiers, billing cycle, payment provider, and renewal terms to be confirmed by owner" />
        </p>
      </section>

      <section id="termination" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">11. Suspension and termination</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          We may suspend or terminate access to a workspace or user account for material breach of
          these terms, security risk, or non-payment (where applicable). Business Admins may also
          deactivate team members or delete a workspace from workspace settings.{' '}
          <Placeholder text="Post-termination data export and retention window to be confirmed" />
        </p>
      </section>

      <section id="intellectual-property" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">12. Intellectual property</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          The SCOOP name, logo, software, user interface, and documentation remain the exclusive
          property of <Placeholder text="Legal Entity Name" /> and its licensors. Except for the
          limited right to use the service under these terms, no intellectual property rights are
          transferred to you.
        </p>
      </section>

      <section id="liability" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">13. Limitation of liability</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          To the maximum extent permitted by applicable law, SCOOP is provided on an &ldquo;as
          is&rdquo; and &ldquo;as available&rdquo; basis.{' '}
          <Placeholder text="Liability cap, indirect-damages exclusion, and governing law / jurisdiction to be confirmed by legal counsel" />
        </p>
      </section>

      <section id="changes" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">14. Changes to the terms</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          We may update these Terms of Service from time to time. When we make material changes, we
          will update the effective date above and provide notice as required.{' '}
          <Placeholder text="Notice period for material changes to be confirmed" />
        </p>
      </section>

      <section id="contact" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">15. Contact information</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          Questions about these Terms of Service may be directed to{' '}
          <Placeholder text="Legal / Support Email Address" /> or{' '}
          <Placeholder text="Registered Business Address" />.
        </p>
      </section>
    </LegalPageLayout>
  );
}

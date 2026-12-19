import { LegalPageLayout, type LegalSectionItem } from './LegalPageLayout';

const SECTIONS: readonly LegalSectionItem[] = [
  { id: 'scope', title: 'Scope of the policy' },
  { id: 'overview', title: 'Subscription and payment overview' },
  { id: 'eligibility', title: 'Refund eligibility' },
  { id: 'non-refundable', title: 'Non-refundable situations' },
  { id: 'duplicate-payments', title: 'Duplicate or erroneous payments' },
  { id: 'cancellation', title: 'Cancellation process' },
  { id: 'request-procedure', title: 'Refund request procedure' },
  { id: 'timelines', title: 'Processing timelines' },
  { id: 'contact', title: 'Contact information' },
];

function Placeholder({ text }: { text: string }) {
  return (
    <span className="inline rounded bg-[#DCE8FA]/70 px-1.5 py-0.5 text-xs font-semibold text-[#14264B]">
      [Placeholder: {text}]
    </span>
  );
}

export function RefundPolicyPage() {
  return (
    <LegalPageLayout
      kicker="Billing & Legal"
      title="Refund Policy"
      summary="This policy outlines how subscription cancellations and refund requests are handled for SCOOP workspaces once commercial billing terms are confirmed."
      lastUpdatedPlaceholder="To be confirmed by Scoop owner"
      sections={SECTIONS}
    >
      <section id="scope" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">1. Scope of the policy</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          This Refund Policy applies to paid subscriptions and workspace charges billed by{' '}
          <Placeholder text="Legal Entity Name" /> for the SCOOP lead management platform. Where a
          separate written agreement exists with a customer, the terms of that written agreement
          prevail.
        </p>
      </section>

      <section id="overview" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">2. Subscription and payment overview</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          SCOOP billing plans, payment methods, and invoicing schedules are subject to the
          commercial terms selected for your workspace.{' '}
          <Placeholder text="Billing cycles (e.g., monthly/annual), accepted currencies, and payment processor to be confirmed by owner" />
        </p>
      </section>

      <section id="eligibility" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">3. Refund eligibility</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          Refund eligibility criteria—including whether trial periods, pro-rata refunds, or
          fixed-window refunds apply—have not yet been finalized.{' '}
          <Placeholder text="Refund eligibility rules and any applicable request window to be confirmed by owner" />
        </p>
      </section>

      <section id="non-refundable" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">
          4. Non-refundable situations (where applicable)
        </h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          <Placeholder text="Specify non-refundable fees, partial-period usage, or third-party taxes/charges if applicable, to be confirmed by owner" />{' '}
          Nothing in this policy limits any mandatory consumer or statutory refund rights under
          applicable law.
        </p>
      </section>

      <section id="duplicate-payments" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">5. Duplicate or erroneous payments</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          If you believe your workspace was charged more than once for the same billing period or
          billed in error due to a technical or invoicing issue, please report the transaction
          details to us so we can investigate and resolve verified billing errors.{' '}
          <Placeholder text="Timeframe for reporting billing discrepancies to be confirmed by owner" />
        </p>
      </section>

      <section id="cancellation" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">6. Cancellation process</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          Business Admins can request workspace cancellation or manage workspace status through{' '}
          <Placeholder text="Billing portal or support email cancellation instructions to be confirmed by owner" />
          .{' '}
          <Placeholder text="Notice period and access until end of billing cycle to be confirmed" />
        </p>
      </section>

      <section id="request-procedure" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">7. Refund request procedure</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          To submit a refund or billing-review request, contact{' '}
          <Placeholder text="Billing Support Email Address" /> with your workspace name, business
          admin email address, invoice or transaction reference, and the reason for the request.
        </p>
      </section>

      <section id="timelines" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">8. Processing timelines</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          Approved refunds are issued back to the original payment method where supported by the
          payment processor.{' '}
          <Placeholder text="Review SLA and bank/card settlement timeline to be confirmed by owner" />
        </p>
      </section>

      <section id="contact" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-lg font-bold text-[#14264B]">9. Contact information</h2>
        <p className="text-sm leading-relaxed text-[#18243A]">
          For billing or refund inquiries, please reach out to{' '}
          <Placeholder text="Billing / Support Email Address" /> at{' '}
          <Placeholder text="Registered Business Address" />.
        </p>
      </section>
    </LegalPageLayout>
  );
}

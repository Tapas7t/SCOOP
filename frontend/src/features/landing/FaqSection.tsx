import { Minus, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';

const FAQS = [
  {
    q: 'How does Scoop handle CSV imports and duplicate leads?',
    a: 'Business admins can upload CSV files up to 50,000 rows, map Phone or Email alongside Name, City, Source, and extra fields, and choose either to skip duplicate records or update non-status fields on existing matches.',
  },
  {
    q: 'How do manual and round-robin lead distribution work?',
    a: 'During import, admins can share leads round-robin across available agents who are under their open-lead cap, assign the batch to one agent, or leave them unassigned to distribute manually in bulk from the Leads page.',
  },
  {
    q: 'What happens when a lead is overdue or goes stale?',
    a: 'Scoop checks response-time rules every 5 minutes against your configured working hours. Leads not contacted in time receive an Overdue or Stale badge, trigger alerts, and can optionally be auto-reassigned.',
  },
  {
    q: 'How do sales agents log Call and WhatsApp follow-ups?',
    a: 'From any lead, agents tap Call or WhatsApp and immediately log a structured outcome (such as Interested, Call back later, or No answer) with an optional note and next follow-up date.',
  },
  {
    q: 'What roles does Scoop support?',
    a: 'Scoop separates access into Platform Owner (/platform for tenant provisioning and signup approvals), Business Admin (/admin for leads, imports, team caps, rules, and analytics), and Sales Agent (/agent for mobile follow-ups).',
  },
] as const;

export function FaqSection() {
  const [openIndex, setOpenIndex] = useState<number>(0);

  return (
    <section
      id="faq"
      aria-labelledby="faq-heading"
      className="relative border-t border-gray-200/80 bg-[#F5F5F0] py-20 lg:py-28"
    >
      <div className="mx-auto max-w-4xl px-5 sm:px-8">
        <div className="text-center">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 bg-white px-2.5 py-1 text-[10px] font-semibold tracking-[0.14em] text-[#14264B] uppercase">
            <span className="size-1.5 rounded-xs bg-[#2240AE]" aria-hidden="true" />
            FAQ
          </span>

          <h2
            id="faq-heading"
            className="mt-4 text-3xl leading-[1.12] font-bold tracking-[-0.025em] text-[#14264B] sm:text-4xl lg:text-[2.75rem]"
          >
            Your <span className="italic font-medium">Questions,</span> Answered Clearly
          </h2>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/signup"
              className="scoop-chamfer scoop-lift bg-[#14264B] px-5 py-2.5 text-[11px] font-semibold tracking-[0.12em] text-white uppercase hover:bg-[#2240AE]"
            >
              Create workspace
            </Link>
            <Link
              to="/login"
              className="scoop-chamfer border border-[#14264B]/20 bg-white px-5 py-2.5 text-[11px] font-semibold tracking-[0.12em] text-[#14264B] uppercase hover:border-[#2240AE]"
            >
              Sign in
            </Link>
          </div>
        </div>

        <div className="mt-12 divide-y divide-gray-200 border-y border-gray-200">
          {FAQS.map((item, idx) => {
            const isOpen = openIndex === idx;
            return (
              <div key={item.q} className="py-5">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => {
                    setOpenIndex((prev) => (prev === idx ? -1 : idx));
                  }}
                  className="flex w-full items-center justify-between gap-4 text-left"
                >
                  <span className="flex items-center gap-3 text-base font-semibold text-[#14264B] sm:text-lg">
                    <span className="size-1.5 shrink-0 rounded-full bg-[#2240AE]" />
                    {item.q}
                  </span>
                  <span className="inline-flex size-7 shrink-0 items-center justify-center rounded border border-gray-300 bg-white text-[#64728A]">
                    {isOpen ? <Minus className="size-3.5" /> : <Plus className="size-3.5" />}
                  </span>
                </button>
                {isOpen && (
                  <p className="mt-3 pl-4.5 text-sm leading-relaxed text-[#64728A]">{item.a}</p>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

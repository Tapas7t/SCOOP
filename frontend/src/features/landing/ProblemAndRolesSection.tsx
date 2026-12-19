import { ChevronDown } from 'lucide-react';
import { motion } from 'motion/react';
import { useState } from 'react';
import { Link } from 'react-router';
import { ROLE_EXPERIENCES } from './landingData';

interface ProblemAndRolesSectionProps {
  reducedMotion: boolean;
}

function RoleVisual({ roleId }: { roleId: 'platform' | 'admin' | 'agent' }) {
  if (roleId === 'platform') {
    return (
      <div className="w-full max-w-[220px] rounded-xl border border-[#DCE8FA] bg-white p-3 text-left shadow-sm">
        <div className="flex items-center justify-between border-b border-gray-100 pb-2 text-[10px] font-semibold text-[#14264B]">
          <span>Tenants</span>
          <span className="rounded bg-[#DCE8FA] px-1.5 py-0.5 text-[#2240AE]">Active</span>
        </div>
        <div className="mt-2 space-y-1.5 text-[10px]">
          <div className="flex items-center justify-between rounded bg-[#F5F5F0] px-2 py-1">
            <span className="font-medium text-[#18243A]">Acme Realty</span>
            <span className="text-[#2240AE]">Approved</span>
          </div>
          <div className="flex items-center justify-between rounded bg-[#F5F5F0] px-2 py-1">
            <span className="font-medium text-[#18243A]">Urban Homes</span>
            <span className="text-[#64728A]">Pending</span>
          </div>
        </div>
      </div>
    );
  }
  if (roleId === 'admin') {
    return (
      <div className="w-full max-w-[220px] rounded-xl border border-[#DCE8FA] bg-white p-3 text-left shadow-sm">
        <div className="flex items-center justify-between border-b border-gray-100 pb-2 text-[10px] font-semibold text-[#14264B]">
          <span>Pipeline &amp; SLAs</span>
          <span className="tabular-nums text-[#2240AE]">12.5%</span>
        </div>
        <div className="mt-2.5 space-y-2">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#DCE8FA]">
            <div className="h-full w-4/5 rounded-full bg-[#2240AE]" />
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#DCE8FA]">
            <div className="h-full w-1/2 rounded-full bg-[#3A5FD6]" />
          </div>
          <div className="flex justify-between text-[10px] text-[#64728A]">
            <span>26 Overdue</span>
            <span>14 Stale</span>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="w-full max-w-[220px] rounded-xl border border-[#DCE8FA] bg-white p-3 text-left shadow-sm">
      <div className="flex items-center justify-between border-b border-gray-100 pb-2 text-[10px] font-semibold text-[#14264B]">
        <span>My leads</span>
        <span className="rounded bg-red-50 px-1.5 py-0.5 text-red-700">Due today</span>
      </div>
      <div className="mt-2 flex items-center justify-between rounded bg-[#F5F5F0] px-2 py-1.5 text-[10px]">
        <span className="font-semibold text-[#18243A]">Siddharth C.</span>
        <div className="flex gap-1">
          <span className="rounded bg-[#2240AE] px-1.5 py-0.5 font-semibold text-white">Call</span>
          <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-semibold text-emerald-800">
            WA
          </span>
        </div>
      </div>
    </div>
  );
}

export function ProblemAndRolesSection({ reducedMotion }: ProblemAndRolesSectionProps) {
  const [openRow, setOpenRow] = useState<'overview' | 'sla' | null>('overview');

  return (
    <>
      {/* SECTION 2: THE PROBLEM & SOLUTION SPLIT (Ref: Image 3 + Real Scoop Agent Screenshot) */}
      <section
        id="problem"
        aria-labelledby="problem-heading"
        className="relative bg-white py-20 lg:py-28"
      >
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12 lg:gap-14">
            {/* Left: Textured light-blue frame holding actual Scoop Agent UI screenshot */}
            <motion.div
              initial={reducedMotion ? false : { opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="min-w-0 lg:col-span-6"
            >
              <div className="scoop-pastel-frame overflow-hidden rounded-2xl p-5 shadow-lg shadow-[#14264B]/6 sm:p-7">
                <div className="relative z-10 overflow-hidden rounded-xl border border-white/80 bg-white shadow-md">
                  <img
                    src="/landing/scoop-agent-leads.png"
                    alt="Scoop Sales Agent My Leads workspace showing New, Follow-ups due, All open, Closed tabs and Overdue lead cards"
                    className="block h-auto w-full object-cover object-top"
                    loading="lazy"
                  />
                </div>
              </div>
            </motion.div>

            {/* Right: Editorial heading, bullets, and expandable details */}
            <div className="min-w-0 lg:col-span-6">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 bg-[#F5F5F0] px-2.5 py-1 text-[10px] font-semibold tracking-[0.14em] text-[#14264B] uppercase">
                <span className="size-1.5 rounded-xs bg-[#2240AE]" aria-hidden="true" />
                The problem &amp; solution
              </span>

              <h2
                id="problem-heading"
                className="mt-5 text-3xl leading-[1.12] font-bold tracking-[-0.025em] text-[#14264B] sm:text-4xl lg:text-[2.65rem]"
              >
                Most teams respond <span className="italic font-medium">too late</span>—hours or
                even days after a lead comes in.
              </h2>

              <ul className="mt-6 space-y-2.5 text-sm text-[#64728A]">
                <li className="flex items-start gap-2.5">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#2240AE]" />
                  <span>Unclaimed CSV rows sit in shared sheets with no assigned owner</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#2240AE]" />
                  <span>Calls and WhatsApp messages happen on phones without a shared log</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#2240AE]" />
                  <span>
                    Scoop flags Overdue and Stale leads every 5 minutes so every next step stays
                    visible
                  </span>
                </li>
              </ul>

              <div className="mt-7 divide-y divide-gray-200 border-y border-gray-200">
                <div>
                  <button
                    type="button"
                    aria-expanded={openRow === 'overview'}
                    onClick={() => {
                      setOpenRow((r) => (r === 'overview' ? null : 'overview'));
                    }}
                    className="flex w-full items-center justify-between py-3.5 text-left text-base font-semibold text-[#14264B]"
                  >
                    <span>Platform Overview</span>
                    <ChevronDown
                      className={`size-4 text-[#64728A] transition-transform ${
                        openRow === 'overview' ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {openRow === 'overview' && (
                    <p className="pb-4 text-xs leading-relaxed text-[#64728A]">
                      Import CSVs up to 50,000 rows, distribute leads round-robin under agent caps,
                      and give reps a mobile-first queue with Call and WhatsApp outcome logging.
                    </p>
                  )}
                </div>
                <div>
                  <button
                    type="button"
                    aria-expanded={openRow === 'sla'}
                    onClick={() => {
                      setOpenRow((r) => (r === 'sla' ? null : 'sla'));
                    }}
                    className="flex w-full items-center justify-between py-3.5 text-left text-base font-semibold text-[#14264B]"
                  >
                    <span>Why 5-Minute SLA Checks Matter</span>
                    <ChevronDown
                      className={`size-4 text-[#64728A] transition-transform ${
                        openRow === 'sla' ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {openRow === 'sla' && (
                    <p className="pb-4 text-xs leading-relaxed text-[#64728A]">
                      Admins configure working hours, first-contact deadlines, stale thresholds,
                      and optional auto-reassignment so uncontacted leads never go unnoticed.
                    </p>
                  )}
                </div>
              </div>

              <div className="mt-6">
                <Link
                  to="/signup"
                  className="scoop-chamfer scoop-lift inline-flex items-center bg-[#14264B] px-5 py-2.5 text-[11px] font-semibold tracking-[0.12em] text-white uppercase hover:bg-[#2240AE]"
                >
                  Create workspace
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 3: 3-COLUMN CHAMFERED ROLE CARDS (Ref: Image 4 — Real Scoop Roles) */}
      <section
        id="roles"
        aria-labelledby="roles-heading"
        className="relative bg-[#F5F5F0] py-20 lg:py-28"
      >
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <div className="mb-12 max-w-2xl">
            <span className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 bg-white px-2.5 py-1 text-[10px] font-semibold tracking-[0.14em] text-[#14264B] uppercase">
              <span className="size-1.5 rounded-xs bg-[#2240AE]" aria-hidden="true" />
              Role-based workspaces
            </span>
            <h2
              id="roles-heading"
              className="mt-4 text-3xl leading-[1.12] font-bold tracking-[-0.025em] text-[#14264B] sm:text-4xl"
            >
              Clear <span className="italic font-medium">ownership</span> for every role
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            {ROLE_EXPERIENCES.map((role, index) => (
                <motion.article
                  key={role.id}
                  initial={reducedMotion ? false : { opacity: 0, y: 16 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.25 }}
                  transition={{
                    duration: 0.4,
                    delay: reducedMotion ? 0 : index * 0.08,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                  className="scoop-role-card flex flex-col justify-between border border-gray-200/90 bg-white p-6 shadow-xs"
                >
                  <div>
                    <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                      <span className="text-sm font-semibold text-[#14264B]">{role.role}</span>
                      <span className="font-mono text-[11px] text-[#64728A]">{role.routeHint}</span>
                    </div>

                    <div className="relative my-6 flex items-center justify-center py-2">
                      <div
                        className="absolute size-28 rounded-full bg-[#DCE8FA]/70 blur-xl"
                        aria-hidden="true"
                      />
                      <div className="relative z-10 flex w-full justify-center">
                        <RoleVisual roleId={role.id} />
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-gray-100 pt-4">
                    <h3 className="text-base font-bold text-[#14264B]">{role.headline}</h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#64728A]">{role.summary}</p>
                  </div>
                </motion.article>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

import { FileSpreadsheet, Search } from 'lucide-react';
import { motion } from 'motion/react';
import { useState } from 'react';
import { EditorialQuestion } from './EditorialQuestion';
import { INITIAL_DEMO_LEADS, STATUS_META, type DemoLeadStatus } from './landingData';

interface LeadManagementSectionProps {
  reducedMotion: boolean;
}

export function LeadManagementSection({ reducedMotion }: LeadManagementSectionProps) {
  const [statusFilter, setStatusFilter] = useState<DemoLeadStatus | 'all'>('all');
  const [search, setSearch] = useState('');
  const [dupPolicy, setDupPolicy] = useState<'skip' | 'update'>('skip');

  const filtered = INITIAL_DEMO_LEADS.filter((lead) => {
    const matchStatus = statusFilter === 'all' || lead.status === statusFilter;
    const q = search.trim().toLowerCase();
    const matchSearch =
      q === '' || lead.name.toLowerCase().includes(q) || lead.city.toLowerCase().includes(q);
    return matchStatus && matchSearch;
  });

  return (
    <section
      id="lead-management"
      aria-labelledby="lead-mgmt-question"
      className="relative bg-[#14264B] py-24 text-white lg:py-32"
    >
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12 lg:gap-14">
          {/* Left 7 cols: Real Scoop Pipeline + CSV Duplicate UI */}
          <motion.div
            initial={reducedMotion ? false : { opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            className="min-w-0 order-2 lg:order-1 lg:col-span-7"
          >
            <div className="overflow-hidden rounded-2xl border border-white/15 bg-white text-[#18243A] shadow-2xl">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-[#F5F5F0] px-4 py-3">
                <span className="text-xs font-bold tracking-tight text-[#14264B]">
                  Admin · Leads &amp; CSV Import (Sample Data)
                </span>
                <div className="flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white p-0.5 text-[11px]">
                  <span className="px-2 font-medium text-[#64728A]">Duplicates:</span>
                  {(['skip', 'update'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => {
                        setDupPolicy(p);
                      }}
                      className={`rounded-md px-2.5 py-1 font-semibold capitalize transition-colors ${
                        dupPolicy === p ? 'bg-[#2240AE] text-white' : 'text-[#64728A]'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-4 sm:p-5">
                {/* CSV summary bar */}
                <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[#DCE8FA] bg-[#DCE8FA]/45 px-3.5 py-2.5 text-xs">
                  <div className="flex items-center gap-2.5">
                    <FileSpreadsheet className="size-4 shrink-0 text-[#2240AE]" />
                    <span className="font-medium text-[#14264B]">
                      oct-leads.csv ·{' '}
                      {dupPolicy === 'skip'
                        ? 'Skipping matching phones/emails'
                        : 'Updating city & source on matches'}
                    </span>
                  </div>
                  <span className="hidden font-semibold text-[#2240AE] sm:inline">
                    Up to 50,000 rows
                  </span>
                </div>

                {/* Filter bar */}
                <div className="mb-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-[#64728A]" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => {
                        setSearch(e.target.value);
                      }}
                      placeholder="Filter sample leads…"
                      aria-label="Filter sample leads"
                      className="w-full rounded-lg border border-gray-200 bg-[#F5F5F0]/60 py-1.5 pr-3 pl-8 text-xs text-[#18243A] placeholder:text-[#64728A] focus:border-[#2240AE] focus:bg-white focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {(['all', 'new', 'contacted', 'qualified', 'won'] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => {
                          setStatusFilter(s);
                        }}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-semibold capitalize transition-colors ${
                          statusFilter === s
                            ? 'bg-[#14264B] text-white'
                            : 'bg-gray-100 text-[#64728A] hover:bg-gray-200'
                        }`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="divide-y divide-gray-100">
                  {filtered.slice(0, 4).map((lead) => {
                    const meta = STATUS_META[lead.status];
                    return (
                      <div
                        key={lead.id}
                        className="flex items-center justify-between gap-3 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-[#18243A]">{lead.name}</p>
                          <p className="truncate text-[11px] text-[#64728A]">
                            {lead.city} · {lead.source}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {lead.overdue && (
                            <span className="rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">
                              Overdue
                            </span>
                          )}
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                          >
                            <span className={`size-1.5 rounded-full ${meta.dotClass}`} />
                            {meta.label}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </motion.div>

          {/* Right 5 cols: Question -> Solution */}
          <div className="min-w-0 order-1 lg:order-2 lg:col-span-5">
            <p className="text-[11px] font-semibold tracking-[0.16em] text-[#AFC9FF] uppercase">
              02 · Lead management
            </p>
            <div id="lead-mgmt-question" className="mt-4">
              <EditorialQuestion
                text="Still managing leads across scattered spreadsheets?"
                tone="navy"
                reducedMotion={reducedMotion}
                className="text-3xl leading-[1.06] font-bold tracking-[-0.03em] text-white sm:text-4xl lg:text-[2.85rem]"
              />
            </div>

            <motion.div
              initial={reducedMotion ? false : { opacity: 0, y: 14 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.3 }}
              transition={{ duration: 0.45, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
              className="mt-7 border-t border-white/15 pt-6"
            >
              <p className="text-xl font-bold tracking-[-0.02em] text-[#AFC9FF] sm:text-2xl">
                One organized pipeline. Every lead accounted for.
              </p>
              <p className="mt-3 max-w-[46ch] text-sm leading-relaxed text-white/75 sm:text-base">
                Import CSVs up to 50,000 rows, skip or update duplicate contacts automatically, and
                filter every lead by status, source, assignee, or Overdue flag.
              </p>
            </motion.div>
          </div>
        </div>
      </div>
    </section>
  );
}

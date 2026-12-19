import { FileSpreadsheet, MessageCircle, Phone, Search, UserPlus } from 'lucide-react';
import { motion } from 'motion/react';
import { useState } from 'react';
import {
  DEMO_AGENTS,
  INITIAL_DEMO_LEADS,
  INITIAL_DEMO_TIMELINE,
  STATUS_META,
  type DemoActivity,
  type DemoLeadStatus,
} from './landingData';

interface ZigZagShowcaseSectionProps {
  reducedMotion: boolean;
}

export function ZigZagShowcaseSection({ reducedMotion }: ZigZagShowcaseSectionProps) {
  // 01: Leads & CSV state
  const [statusFilter, setStatusFilter] = useState<DemoLeadStatus | 'all'>('all');
  const [search, setSearch] = useState('');
  const [dupPolicy, setDupPolicy] = useState<'skip' | 'update'>('skip');

  // 02: Distribution state
  const [agents, setAgents] = useState(DEMO_AGENTS);
  const [unassignedLeft, setUnassignedLeft] = useState(4);

  // 03: Agent follow-up state
  const [timeline, setTimeline] = useState<DemoActivity[]>(INITIAL_DEMO_TIMELINE.slice(0, 3));
  const [logFeedback, setLogFeedback] = useState<string | null>(null);

  const filteredLeads = INITIAL_DEMO_LEADS.filter((lead) => {
    const matchStatus = statusFilter === 'all' || lead.status === statusFilter;
    const q = search.trim().toLowerCase();
    const matchSearch =
      q === '' || lead.name.toLowerCase().includes(q) || lead.city.toLowerCase().includes(q);
    return matchStatus && matchSearch;
  });

  const routeSampleLead = () => {
    if (unassignedLeft <= 0) return;
    const next = [...agents]
      .sort((a, b) => a.openLeads - b.openLeads)
      .find((a) => a.openLeads < a.cap);
    if (!next) return;
    setAgents((prev) =>
      prev.map((a) => (a.id === next.id ? { ...a, openLeads: a.openLeads + 1 } : a)),
    );
    setUnassignedLeft((c) => c - 1);
  };

  const logSampleAction = (channel: 'call' | 'whatsapp', outcome: string) => {
    const entry: DemoActivity = {
      id: `act-${String(Date.now())}`,
      type: channel,
      summary: `${channel === 'call' ? 'Call' : 'WhatsApp'} logged (sample) · ${outcome}`,
      actor: 'Rahul Verma',
      when: 'Just now',
    };
    setTimeline((prev) => [entry, ...prev.slice(0, 2)]);
    setLogFeedback(`Sample ${channel} outcome "${outcome}" recorded in preview.`);
  };

  return (
    <section
      id="workflow"
      aria-labelledby="workflow-heading"
      className="relative bg-white py-20 lg:py-28"
    >
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        {/* Centered Header (Ref: Image 5) */}
        <div className="mx-auto mb-16 max-w-2xl text-center">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 bg-[#F5F5F0] px-2.5 py-1 text-[10px] font-semibold tracking-[0.14em] text-[#14264B] uppercase">
            <span className="size-1.5 rounded-xs bg-[#2240AE]" aria-hidden="true" />
            Not magic — a proven workflow
          </span>
          <h2
            id="workflow-heading"
            className="mt-4 text-3xl leading-[1.12] font-bold tracking-[-0.025em] text-[#14264B] sm:text-4xl lg:text-[2.75rem]"
          >
            A structured <span className="italic font-medium">approach to import, assign,</span> and
            follow up every lead
          </h2>
        </div>

        <div className="space-y-20 lg:space-y-24">
          {/* ROW 01: Text Left, Interactive Leads & CSV Frame Right */}
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-14">
            <div className="min-w-0 lg:col-span-5">
              <div className="flex items-start gap-3">
                <span className="mt-1 text-xs font-bold tabular-nums text-[#64728A]">01</span>
                <div>
                  <h3 className="text-xl font-bold text-[#14264B] sm:text-2xl">
                    Lead Capture &amp; CSV Import
                    <span className="mt-0.5 block font-semibold text-[#2240AE]">
                      Clean pipeline without duplicates
                    </span>
                  </h3>
                  <ul className="mt-4 space-y-2 text-sm text-[#64728A]">
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#2240AE]" />
                      <span>Upload CSV files up to 50,000 rows with column mapping</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#2240AE]" />
                      <span>Skip duplicate contacts or update city and source in place</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#2240AE]" />
                      <span>Filter by status, agent, source, or Overdue/Stale flags</span>
                    </li>
                  </ul>
                  <div className="mt-5 h-0.5 w-36 bg-gradient-to-r from-[#2240AE] to-gray-200" />
                </div>
              </div>
            </div>

            <motion.div
              initial={reducedMotion ? false : { opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="min-w-0 lg:col-span-7"
            >
              <div className="scoop-pastel-frame overflow-hidden rounded-2xl p-5 sm:p-7">
                <div className="relative z-10 overflow-hidden rounded-xl border border-white/80 bg-white p-4 shadow-md sm:p-5">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#14264B]">
                      <FileSpreadsheet className="size-4 text-[#2240AE]" />
                      Leads &amp; CSV Duplicate Policy (Sample)
                    </span>
                    <div className="flex rounded-md border border-gray-200 bg-[#F5F5F0] p-0.5 text-[11px]">
                      {(['skip', 'update'] as const).map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => {
                            setDupPolicy(p);
                          }}
                          className={`rounded px-2.5 py-0.5 font-semibold capitalize ${
                            dupPolicy === p ? 'bg-[#2240AE] text-white' : 'text-[#64728A]'
                          }`}
                        >
                          {p} duplicates
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-[#64728A]" />
                      <input
                        type="text"
                        value={search}
                        onChange={(e) => {
                          setSearch(e.target.value);
                        }}
                        placeholder="Search sample leads…"
                        aria-label="Search sample leads"
                        className="w-full rounded-lg border border-gray-200 bg-[#F5F5F0]/60 py-1.5 pr-3 pl-8 text-xs focus:border-[#2240AE] focus:bg-white focus:outline-none"
                      />
                    </div>
                    <div className="flex gap-1">
                      {(['all', 'new', 'contacted', 'won'] as const).map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => {
                            setStatusFilter(s);
                          }}
                          className={`rounded-md px-2 py-1 text-[11px] font-semibold capitalize ${
                            statusFilter === s
                              ? 'bg-[#14264B] text-white'
                              : 'bg-gray-100 text-[#64728A]'
                          }`}
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="divide-y divide-gray-100 text-xs">
                    {filteredLeads.slice(0, 4).map((lead) => {
                      const meta = STATUS_META[lead.status];
                      return (
                        <div
                          key={lead.id}
                          className="flex items-center justify-between gap-3 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-[#18243A]">{lead.name}</p>
                            <p className="truncate text-[11px] text-[#64728A]">
                              {lead.city} · {lead.source}
                            </p>
                          </div>
                          <span
                            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                          >
                            <span className={`size-1.5 rounded-full ${meta.dotClass}`} />
                            {meta.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </motion.div>
          </div>

          {/* ROW 02: Interactive Distribution Frame Left, Text Right */}
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-14">
            <motion.div
              initial={reducedMotion ? false : { opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="min-w-0 order-2 lg:order-1 lg:col-span-7"
            >
              <div className="scoop-pastel-frame overflow-hidden rounded-2xl p-5 sm:p-7">
                <div className="relative z-10 overflow-hidden rounded-xl border border-white/80 bg-white p-4 shadow-md sm:p-5">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3">
                    <span className="text-xs font-bold text-[#14264B]">
                      Round-Robin &amp; Agent Caps (Sample)
                    </span>
                    <button
                      type="button"
                      disabled={unassignedLeft === 0}
                      onClick={routeSampleLead}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#2240AE] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#14264B] disabled:opacity-50"
                    >
                      <UserPlus className="size-3.5" />
                      Route sample lead ({unassignedLeft} left)
                    </button>
                  </div>

                  <div className="space-y-3">
                    {agents.map((agent) => {
                      const pct = Math.min(100, Math.round((agent.openLeads / agent.cap) * 100));
                      return (
                        <div
                          key={agent.id}
                          className="rounded-xl border border-gray-200 bg-[#F5F5F0]/60 p-3"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-[#14264B]">{agent.name}</span>
                            <span className="tabular-nums text-[#64728A]">
                              {agent.openLeads} / {agent.cap} open cap
                            </span>
                          </div>
                          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#DCE8FA]">
                            <div
                              className="h-full rounded-full bg-[#2240AE] transition-all duration-300"
                              style={{ width: `${String(pct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </motion.div>

            <div className="min-w-0 order-1 lg:order-2 lg:col-span-5">
              <div className="flex items-start gap-3">
                <span className="mt-1 text-xs font-bold tabular-nums text-[#64728A]">02</span>
                <div>
                  <h3 className="text-xl font-bold text-[#14264B] sm:text-2xl">
                    Manual &amp; Auto Distribution
                    <span className="mt-0.5 block font-semibold text-[#2240AE]">
                      Structured assignment, clear ownership
                    </span>
                  </h3>
                  <ul className="mt-4 space-y-2 text-sm text-[#64728A]">
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#2240AE]" />
                      <span>Share imported leads round-robin across available agents</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#2240AE]" />
                      <span>Respect per-agent open-lead caps automatically</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#2240AE]" />
                      <span>Bulk-assign or reassign leads manually from the Leads table</span>
                    </li>
                  </ul>
                  <div className="mt-5 h-0.5 w-36 bg-gradient-to-r from-[#2240AE] to-gray-200" />
                </div>
              </div>
            </div>
          </div>

          {/* ROW 03: Text Left, Agent Follow-up & Timeline Frame Right */}
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-14">
            <div className="min-w-0 lg:col-span-5">
              <div className="flex items-start gap-3">
                <span className="mt-1 text-xs font-bold tabular-nums text-[#64728A]">03</span>
                <div>
                  <h3 className="text-xl font-bold text-[#14264B] sm:text-2xl">
                    Consistent Call &amp; WhatsApp Follow-ups
                    <span className="mt-0.5 block font-semibold text-[#2240AE]">
                      Never let a lead go unanswered
                    </span>
                  </h3>
                  <ul className="mt-4 space-y-2 text-sm text-[#64728A]">
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#2240AE]" />
                      <span>One-tap Call and WhatsApp actions from every lead card</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#2240AE]" />
                      <span>Log structured contact outcomes and schedule next follow-up dates</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#2240AE]" />
                      <span>Every note, call, and status change recorded on the timeline</span>
                    </li>
                  </ul>
                  <div className="mt-5 h-0.5 w-36 bg-gradient-to-r from-[#2240AE] to-gray-200" />
                </div>
              </div>
            </div>

            <motion.div
              initial={reducedMotion ? false : { opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="min-w-0 lg:col-span-7"
            >
              <div className="scoop-pastel-frame overflow-hidden rounded-2xl p-5 sm:p-7">
                <div className="relative z-10 space-y-4 overflow-hidden rounded-xl border border-white/80 bg-white p-4 shadow-md sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-[#F5F5F0]/70 p-3.5">
                    <div>
                      <p className="text-sm font-bold text-[#14264B]">Pooja Kulkarni (Sample)</p>
                      <p className="text-xs text-[#64728A]">+91 97451 01851 · Walk-in</p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          logSampleAction('call', 'Interested');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#2240AE] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#14264B]"
                      >
                        <Phone className="size-3.5" />
                        Simulate Call
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          logSampleAction('whatsapp', 'Call back later');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                      >
                        <MessageCircle className="size-3.5" />
                        Simulate WhatsApp
                      </button>
                    </div>
                  </div>

                  {logFeedback && (
                    <p className="rounded-lg bg-[#DCE8FA]/50 px-3 py-2 text-xs font-medium text-[#2240AE]">
                      {logFeedback}
                    </p>
                  )}

                  <ol className="divide-y divide-gray-100 rounded-xl border border-gray-200 text-xs">
                    {timeline.map((item) => (
                      <li key={item.id} className="flex items-start justify-between gap-3 p-3">
                        <div>
                          <p className="font-medium text-[#18243A]">{item.summary}</p>
                          <p className="mt-0.5 text-[11px] text-[#64728A]">by {item.actor}</p>
                        </div>
                        <span className="shrink-0 text-[11px] text-[#64728A]">{item.when}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            </motion.div>
          </div>

          {/* ROW 04: Real Scoop Admin Dashboard Screenshot Left, Text Right */}
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-14">
            <motion.div
              initial={reducedMotion ? false : { opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="min-w-0 order-2 lg:order-1 lg:col-span-7"
            >
              <div className="scoop-pastel-frame overflow-hidden rounded-2xl p-5 sm:p-7">
                <div className="relative z-10 overflow-hidden rounded-xl border border-white/80 bg-white shadow-md">
                  <img
                    src="/landing/scoop-admin-dashboard.jpg"
                    alt="Actual Scoop Admin Dashboard showing Needs attention counts, Leads, Open, Won, Deal value, Conversion percentage, and Pipeline breakdown"
                    className="block h-auto w-full object-cover object-top"
                    loading="lazy"
                  />
                </div>
              </div>
            </motion.div>

            <div className="min-w-0 order-1 lg:order-2 lg:col-span-5">
              <div className="flex items-start gap-3">
                <span className="mt-1 text-xs font-bold tabular-nums text-[#64728A]">04</span>
                <div>
                  <h3 className="text-xl font-bold text-[#14264B] sm:text-2xl">
                    Performance Tracking
                    <span className="mt-0.5 block font-semibold text-[#2240AE]">
                      Measure conversion and response speed
                    </span>
                  </h3>
                  <ul className="mt-4 space-y-2 text-sm text-[#64728A]">
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#2240AE]" />
                      <span>Track Overdue, Stale, and unassigned leads at a glance</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#2240AE]" />
                      <span>Monitor Won count, Deal value, and conversion rate by period</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#2240AE]" />
                      <span>Drill directly from any dashboard figure into filtered Leads</span>
                    </li>
                  </ul>
                  <div className="mt-5 h-0.5 w-36 bg-gradient-to-r from-[#2240AE] to-gray-200" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

import { BarChart3, UserCheck } from 'lucide-react';
import { motion, useScroll, useTransform } from 'motion/react';
import { useRef, useState } from 'react';
import { EditorialQuestion } from './EditorialQuestion';
import { ANALYTICS_SERIES, DEMO_AGENTS, STATUS_META } from './landingData';

interface TeamPerformanceSectionProps {
  reducedMotion: boolean;
}

export function TeamPerformanceSection({ reducedMotion }: TeamPerformanceSectionProps) {
  const [range, setRange] = useState<'7d' | '30d' | '90d'>('30d');
  const analytics = ANALYTICS_SERIES[range];

  const frameRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: frameRef,
    offset: ['start 92%', 'start 48%'],
  });
  const frameY = useTransform(scrollYProgress, [0, 1], [24, 0]);
  const frameScale = useTransform(scrollYProgress, [0, 1], [0.97, 1]);

  return (
    <section
      id="performance"
      aria-labelledby="performance-question"
      className="relative bg-[#14264B] py-24 text-white lg:py-32"
    >
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-[11px] font-semibold tracking-[0.16em] text-[#AFC9FF] uppercase">
            05 · Team performance
          </p>
          <div id="performance-question" className="mt-4">
            <EditorialQuestion
              text="Can you actually see how your team is performing?"
              tone="navy"
              reducedMotion={reducedMotion}
              className="text-3xl leading-[1.06] font-bold tracking-[-0.03em] text-white sm:text-5xl"
            />
          </div>
          <motion.div
            initial={reducedMotion ? false : { opacity: 0, y: 14 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.3 }}
            transition={{ duration: 0.45, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
            className="mt-6"
          >
            <p className="text-xl font-bold tracking-[-0.02em] text-[#AFC9FF] sm:text-2xl">
              Turn daily activity into measurable performance.
            </p>
            <p className="mx-auto mt-3 max-w-[52ch] text-sm leading-relaxed text-white/75 sm:text-base">
              Inspect leads assigned, contacted, won, lost, conversion rate, and median
              first-contact time across presets without building custom reports.
            </p>
          </motion.div>
        </div>

        {/* Centerpiece Admin Analytics Frame */}
        <motion.div
          ref={frameRef}
          style={reducedMotion ? undefined : { y: frameY, scale: frameScale }}
          className="mt-12 overflow-hidden rounded-2xl border border-white/15 bg-white text-[#18243A] shadow-2xl"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 bg-[#F5F5F0] px-5 py-3">
            <div className="flex items-center gap-2">
              <BarChart3 className="size-4 text-[#2240AE]" />
              <span className="text-xs font-bold text-[#14264B]">
                Admin · Analytics ({analytics.label} — Sample Data)
              </span>
            </div>
            <div className="flex rounded-lg border border-gray-200 bg-white p-0.5">
              {(['7d', '30d', '90d'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    setRange(r);
                  }}
                  className={`rounded-md px-3 py-1 text-xs font-semibold uppercase transition-colors ${
                    range === r ? 'bg-[#14264B] text-white' : 'text-[#64728A]'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-6 p-5 sm:p-6">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: 'Total leads', value: analytics.total },
                { label: 'Contacted', value: analytics.contacted },
                { label: 'Won', value: analytics.won },
                { label: 'Median first contact', value: analytics.medianFirstContact },
              ].map((kpi) => (
                <div
                  key={kpi.label}
                  className="rounded-xl border border-gray-200 bg-[#F5F5F0]/70 p-4"
                >
                  <p className="text-xs text-[#64728A]">{kpi.label}</p>
                  <p className="mt-1 text-2xl font-bold tabular-nums text-[#14264B]">{kpi.value}</p>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="min-w-0 space-y-3 rounded-xl border border-gray-200 bg-[#F5F5F0]/60 p-4 lg:col-span-6">
                <p className="text-xs font-semibold text-[#14264B]">Pipeline breakdown</p>
                {analytics.pipeline.map((stage) => {
                  const meta = STATUS_META[stage.status];
                  return (
                    <div key={stage.status} className="space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span className="font-medium text-[#18243A]">{meta.label}</span>
                        <span className="tabular-nums text-[#64728A]">
                          {stage.count} ({stage.pct}%)
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-[#DCE8FA]">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${meta.dotClass}`}
                          style={{ width: `${String(stage.pct * 2.2)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="min-w-0 rounded-xl border border-gray-200 bg-[#F5F5F0]/60 p-4 lg:col-span-6">
                <div className="mb-3 flex items-center justify-between">
                  <p className="text-xs font-semibold text-[#14264B]">Agent performance</p>
                  <UserCheck className="size-4 text-[#64728A]" />
                </div>
                <div className="divide-y divide-gray-200 text-xs">
                  {DEMO_AGENTS.map((a) => (
                    <div key={a.id} className="flex items-center justify-between py-2.5">
                      <div>
                        <p className="font-semibold text-[#18243A]">{a.name}</p>
                        <p className="text-[#64728A]">Median first contact: {a.firstContact}</p>
                      </div>
                      <div className="text-right tabular-nums">
                        <p className="font-semibold text-[#14264B]">{a.won} won</p>
                        <p className="text-[#64728A]">{a.contacted} contacted</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}

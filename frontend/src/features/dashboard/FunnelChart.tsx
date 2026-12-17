import { Bar, BarChart, LabelList, Rectangle, XAxis, YAxis } from 'recharts';
import type { ReportSummary } from './api';

const LABEL = { new: 'New', contacted: 'Contacted', qualified: 'Qualified', won: 'Won' } as const;
const COLORS = ['#93a5fb', '#6a85f8', '#3651e8', '#059669'];

/** Funnel New → Contacted → Qualified → Won as horizontal bars, with a table for screen readers. */
export function FunnelChart({ funnel }: { funnel: ReportSummary['funnel'] }) {
  const top = funnel[0]?.count ?? 0;
  const data = funnel.map((f, i) => {
    const prev = i === 0 ? null : (funnel[i - 1]?.count ?? 0);
    return {
      name: LABEL[f.stage],
      count: f.count,
      ofTotal: top === 0 ? null : Math.round((f.count / top) * 100),
      ofPrev: prev === null || prev === 0 ? null : Math.round((f.count / prev) * 100),
    };
  });
  const label = (i: number) => {
    const d = data[i];
    if (!d) return '';
    return d.ofTotal === null || i === 0
      ? String(d.count)
      : `${String(d.count)} · ${String(d.ofTotal)}%`;
  };

  return (
    <figure>
      <div aria-hidden="true">
        <BarChart
          responsive
          style={{ width: '100%', height: 200 }}
          data={data}
          layout="vertical"
          margin={{ top: 0, right: 72, bottom: 0, left: 0 }}
          barCategoryGap={8}
        >
          <XAxis type="number" hide domain={[0, Math.max(top, 1)]} />
          <YAxis
            type="category"
            dataKey="name"
            width={80}
            tickLine={false}
            axisLine={false}
            tick={{ fill: '#475569', fontSize: 13 }}
          />
          <Bar
            dataKey="count"
            radius={[0, 6, 6, 0]}
            isAnimationActive={false}
            minPointSize={2}
            shape={(props) => <Rectangle {...props} fill={COLORS[props.index] ?? COLORS[2]} />}
          >
            <LabelList
              dataKey="count"
              content={({ x, y, width, height, index }) => (
                <text
                  x={Number(x) + Number(width) + 6}
                  y={Number(y) + Number(height) / 2}
                  dominantBaseline="central"
                  fontSize={13}
                  fill="#0f172a"
                >
                  {label(Number(index))}
                </text>
              )}
            />
          </Bar>
        </BarChart>
      </div>
      <table className="sr-only">
        <caption>Funnel</caption>
        <thead>
          <tr>
            <th>Stage</th>
            <th>Leads</th>
            <th>Share of all leads</th>
            <th>From the step before</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.name}>
              <th scope="row">{d.name}</th>
              <td>{d.count}</td>
              <td>{d.ofTotal === null ? '—' : `${String(d.ofTotal)}%`}</td>
              <td>{d.ofPrev === null ? '—' : `${String(d.ofPrev)}%`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <figcaption className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
        {data.slice(1).map((d) => (
          <span key={d.name}>
            → {d.name}: {d.ofPrev === null ? '—' : `${String(d.ofPrev)}%`} of the step before
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

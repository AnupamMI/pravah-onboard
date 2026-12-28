"use client";
// Recharts charts, 2D only. Colours come from the theme tokens so both themes stay accessible.
import { Bar, BarChart, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatDate } from "@/lib/dates";
import { BAND_LABEL, type Health } from "@/lib/health";
import type { Task } from "@/lib/types";
import { BAND_COLOR, BandChip, HEALTH_DISCLAIMER, Legend, STATUS_COLOR, STATUS_LABEL, visualStatus, type VisualStatus } from "./ui";

const ORDER: VisualStatus[] = ["completed", "awaiting_verification", "in_progress", "overdue", "not_started"];

// Recharts tooltips keep chart-relative positioning, so instead of a portal they get z-index 50 and may escape
// the chart box; the centre labels sit below them. Styled like every other tooltip (ink, hard shadow).
const TOOLTIP_WRAPPER = { zIndex: 50, outline: "none" } as const;
const ESCAPE = { x: true, y: true } as const;

function TipBox({ children }: { children: React.ReactNode }) {
  return <div className="tip-content">{children}</div>;
}

export function statusCounts(tasks: Task[], today: string) {
  const counts = Object.fromEntries(ORDER.map((s) => [s, 0])) as Record<VisualStatus, number>;
  for (const t of tasks) if (t.status !== "not_needed" && t.origin !== "exit") counts[visualStatus(t, today)]++;
  return counts;
}

/** Donut of task status with the progress % in the middle. */
export function StatusDonut({ tasks, today, progress, size = 168, title = "Progress" }: { tasks: Task[]; today: string; progress: number; size?: number; title?: string }) {
  const counts = statusCounts(tasks, today);
  const data = ORDER.map((s) => ({ key: s, name: STATUS_LABEL[s], value: counts[s] })).filter((d) => d.value > 0);
  return (
    <div className="flex flex-col items-center gap-3">
      <div className="relative" style={{ width: size, height: size }} role="img" aria-label={`${title}: ${progress}%. ${data.map((d) => `${d.value} ${d.name}`).join(", ")}`}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius="66%" outerRadius="96%" paddingAngle={0} stroke="var(--edge)" strokeWidth={2} startAngle={90} endAngle={-270} isAnimationActive={false}>
              {data.map((d) => (
                <Cell key={d.key} fill={STATUS_COLOR[d.key]} />
              ))}
            </Pie>
            <Tooltip
              wrapperStyle={TOOLTIP_WRAPPER}
              allowEscapeViewBox={ESCAPE}
              content={({ active, payload }) =>
                active && payload?.[0] ? (
                  <TipBox>
                    <b>{payload[0].name}</b>
                    <div className="opacity-85">{payload[0].value} of {tasks.length} tasks</div>
                  </TipBox>
                ) : null
              }
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="num text-[34px] leading-none">{progress}<span className="text-lg">%</span></span>
          <span className="label mt-1">{title}</span>
        </div>
      </div>
      <Legend items={ORDER.filter((s) => counts[s] > 0).map((s) => [`${STATUS_LABEL[s]} ${counts[s]}`, STATUS_COLOR[s]])} />
    </div>
  );
}

/** Half-circle gauge 0–100 with band colour; the band thresholds are drawn as the track. */
export function HealthGauge({ health, size = 180 }: { health: Health; size?: number }) {
  const track = [
    { name: "Needs support", value: 50, color: "var(--bad-soft)" },
    { name: "Watch", value: 25, color: "var(--warn-soft)" },
    { name: "On track", value: 25, color: "var(--ok-soft)" },
  ];
  const value = [
    { name: "score", value: health.score },
    { name: "rest", value: 100 - health.score },
  ];
  // Explicit pixel geometry: centre on the bottom edge of a half-height box.
  const outer = size / 2 - 2;
  const h = size / 2 + 6;
  return (
    <div className="flex flex-col items-center">
      <div className="relative" style={{ width: size, height: h }} role="img" aria-label={`Health ${health.score} of 100, ${BAND_LABEL[health.band]}`}>
        <PieChart width={size} height={h} margin={{ top: 0, right: 0, bottom: 0, left: 0 }}>
          <Pie data={track} dataKey="value" cx={size / 2} cy={outer + 2} startAngle={180} endAngle={0} innerRadius={outer * 0.7} outerRadius={outer} stroke="var(--edge)" strokeWidth={1.5} isAnimationActive={false}>
            {track.map((t) => (
              <Cell key={t.name} fill={t.color} />
            ))}
          </Pie>
          <Pie data={value} dataKey="value" cx={size / 2} cy={outer + 2} startAngle={180} endAngle={0} innerRadius={outer * 0.7} outerRadius={outer} stroke="none" isAnimationActive={false}>
            <Cell fill={BAND_COLOR[health.band]} />
            <Cell fill="transparent" />
          </Pie>
        </PieChart>
        <div className="pointer-events-none absolute inset-x-0 bottom-1 flex flex-col items-center">
          <span className="num text-[40px] leading-none">{health.score}</span>
        </div>
      </div>
      <span className="mt-3"><BandChip band={health.band} /></span>
      <p className="meta mt-2 text-center">{HEALTH_DISCLAIMER}</p>
    </div>
  );
}

/** Horizontal 100%-stacked bars of task status per department. */
export function DeptStackedBars({ rows }: { rows: { dept: string; counts: Record<VisualStatus, number>; avg: number }[] }) {
  const data = rows.map((r) => {
    const total = ORDER.reduce((s, k) => s + r.counts[k], 0) || 1;
    const pcts = ORDER.map((k) => Math.round((r.counts[k] / total) * 100));
    pcts[pcts.length - 1] = 100 - pcts.slice(0, -1).reduce((a, b) => a + b, 0); // rounding never exceeds 100
    return { dept: r.dept, avg: r.avg, ...Object.fromEntries(ORDER.map((k, i) => [k, pcts[i]])), raw: r.counts };
  });
  return (
    <div>
      <div style={{ height: 44 + rows.length * 44 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 0, right: 8, bottom: 0, left: 0 }} barCategoryGap={12}>
            <XAxis type="number" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} allowDataOverflow tickFormatter={(v) => `${v}%`} tick={{ fill: "var(--fg-2)", fontSize: 12, fontFamily: "var(--font-jetbrains)" }} axisLine={false} tickLine={false} />
            <YAxis type="category" dataKey="dept" width={112} tick={{ fill: "var(--fg)", fontSize: 13, fontWeight: 600 }} axisLine={false} tickLine={false} />
            <Tooltip
              wrapperStyle={TOOLTIP_WRAPPER}
              allowEscapeViewBox={ESCAPE}
              cursor={{ fill: "var(--muted)" }}
              content={({ active, payload }) => {
                const p = payload?.[0]?.payload as (typeof data)[number] | undefined;
                if (!active || !p) return null;
                return (
                  <TipBox>
                    <div className="mb-1 font-semibold">{p.dept} · avg progress {p.avg}%</div>
                    {ORDER.map((k) => (
                      <div key={k} className="flex justify-between gap-4">
                        <span>{STATUS_LABEL[k]}</span>
                        <span>{p.raw[k]} tasks</span>
                      </div>
                    ))}
                  </TipBox>
                );
              }}
            />
            {ORDER.map((k, i) => (
              <Bar key={k} dataKey={k} name={STATUS_LABEL[k]} stackId="s" fill={STATUS_COLOR[k]} stroke="var(--edge)" strokeWidth={1.5} radius={i === 0 ? [4, 0, 0, 4] : i === ORDER.length - 1 ? [0, 4, 4, 0] : 0} isAnimationActive={false} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-2">
        <Legend items={ORDER.map((k) => [STATUS_LABEL[k], STATUS_COLOR[k]])} />
      </div>
    </div>
  );
}

/** Small line: open overdue tasks per day over the last two weeks. */
export function OverdueTrend({ data, height = 72 }: { data: { date: string; overdue: number }[]; height?: number }) {
  const last = data[data.length - 1]?.overdue ?? 0;
  const first = data[0]?.overdue ?? 0;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="meta">Overdue tasks, last {data.length} days</span>
        <span className={`num text-[14px] ${last > first ? "text-bad" : last < first ? "text-ok" : "text-fg-2"}`}>
          {last > first ? `▲ +${last - first} tasks` : last < first ? `▼ ${last - first} tasks` : "no change"}
        </span>
      </div>
      <div style={{ height }} role="img" aria-label={`Overdue tasks went from ${first} to ${last} over ${data.length} days`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 4 }}>
            <XAxis dataKey="date" hide />
            <YAxis hide domain={[0, "dataMax + 1"]} />
            <Tooltip
              wrapperStyle={TOOLTIP_WRAPPER}
              allowEscapeViewBox={ESCAPE}
              cursor={{ stroke: "var(--edge)", strokeDasharray: "3 3" }}
              content={({ active, payload }) => {
                const p = payload?.[0]?.payload as { date: string; overdue: number } | undefined;
                return active && p ? (
                  <TipBox>
                    <b>{formatDate(p.date)}</b>
                    <div className="opacity-85">{p.overdue} tasks overdue</div>
                  </TipBox>
                ) : null;
              }}
            />
            <Line type="linear" dataKey="overdue" stroke="var(--bad)" strokeWidth={2.5} dot={false} activeDot={{ r: 4, stroke: "var(--edge)", strokeWidth: 2 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

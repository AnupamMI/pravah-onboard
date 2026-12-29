"use client";
// Charts, 2D only. Colours come from the theme tokens so both themes stay accessible. The recharts drawing lives in
// ./rechartsParts and loads after the first paint (it's ~450 KB and measures its box while rendering); the boxes
// here have fixed sizes, so nothing moves when it arrives.
import dynamic from "next/dynamic";
import { BAND_LABEL, type Health } from "@/lib/health";
import type { Task } from "@/lib/types";
import { BandChip, HEALTH_DISCLAIMER, Legend, STATUS_COLOR, STATUS_LABEL, visualStatus, type VisualStatus } from "./ui";
import { ORDER } from "./chartOrder";
import { useIdle } from "@/lib/client/afterPaint";

// Until the drawing arrives, each box shows a quiet outline of the same shape (never an empty box).
function RingOutline({ size, inner, half = false }: { size: number; inner: number; half?: boolean }) {
  const outer = half ? size / 2 - 2 : size * 0.48;
  const w = outer - (half ? outer * inner : size * 0.33);
  return (
    <svg width={size} height={half ? outer + 4 : size} className="absolute top-0 left-0" aria-hidden>
      <path
        d={half ? `M${size / 2 - outer + w / 2},${outer + 2} A${outer - w / 2},${outer - w / 2} 0 0 1 ${size / 2 + outer - w / 2},${outer + 2}` : `M${size / 2},${size / 2 - outer + w / 2} a${outer - w / 2},${outer - w / 2} 0 1,1 -0.01,0`}
        fill="none"
        stroke="var(--surface-2)"
        strokeWidth={w}
      />
    </svg>
  );
}
function BarsOutline({ rows }: { rows: number }) {
  return (
    <div className="flex h-full flex-col justify-around py-1" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton h-5 rounded-[6px]" style={{ width: `${88 - ((i * 13) % 30)}%` }} />
      ))}
    </div>
  );
}
function LineOutline() {
  return (
    <div className="flex h-full items-center" aria-hidden>
      <div className="h-0.5 w-full bg-surface-2" />
    </div>
  );
}

const DonutPie = dynamic(() => import("./rechartsParts").then((m) => m.DonutPie), { ssr: false });
const GaugePies = dynamic(() => import("./rechartsParts").then((m) => m.GaugePies), { ssr: false });
const DeptBars = dynamic(() => import("./rechartsParts").then((m) => m.DeptBars), { ssr: false, loading: () => <BarsOutline rows={4} /> });
const TrendLine = dynamic(() => import("./rechartsParts").then((m) => m.TrendLine), { ssr: false, loading: () => <LineOutline /> });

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
      <div className="relative" style={{ width: size, height: size }} role="img" aria-label={`${title}: ${progress}%. ${data.map((d) => `${d.value} ${d.name}`).join(", ")}`} data-chart-slot>
        <RingOutline size={size} inner={0.66} />
        {useIdle() && <DonutPie data={data} size={size} total={tasks.length} />}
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
      <div className="relative" style={{ width: size, height: h }} role="img" aria-label={`Health ${health.score} of 100, ${BAND_LABEL[health.band]}`} data-chart-slot>
        <RingOutline size={size} inner={0.7} half />
        {useIdle() && <GaugePies track={track} value={value} size={size} h={h} outer={outer} band={health.band} />}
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
      <div style={{ height: 44 + rows.length * 44 }} data-chart-slot>
        {useIdle() ? <DeptBars data={data} /> : <BarsOutline rows={rows.length} />}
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
      <div style={{ height }} role="img" aria-label={`Overdue tasks went from ${first} to ${last} over ${data.length} days`} data-chart-slot>
        {useIdle() ? <TrendLine data={data} /> : <LineOutline />}
      </div>
    </div>
  );
}

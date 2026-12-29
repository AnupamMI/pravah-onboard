"use client";
// The recharts drawing for ./charts — loaded after the first paint (see there). Sizes come from the caller's box.
import { Bar, BarChart, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatDate } from "@/lib/dates";
import type { Band } from "@/lib/health";
import { BAND_COLOR, STATUS_COLOR, STATUS_LABEL, type VisualStatus } from "./ui";
import { ORDER } from "./chartOrder";

// Recharts tooltips keep chart-relative positioning, so instead of a portal they get z-index 50 and may escape
// the chart box; the centre labels sit below them. Styled like every other tooltip (ink, hard shadow).
const TOOLTIP_WRAPPER = { zIndex: 50, outline: "none" } as const;
const ESCAPE = { x: true, y: true } as const;

function TipBox({ children }: { children: React.ReactNode }) {
  return <div className="tip-content">{children}</div>;
}

export function DonutPie({ data, size, total }: { data: { key: VisualStatus; name: string; value: number }[]; size: number; total: number }) {
  return (
        <PieChart width={size} height={size}>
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
                    <div className="opacity-85">{payload[0].value} of {total} tasks</div>
                  </TipBox>
                ) : null
              }
            />
</PieChart>
  );
}

type Slice = { name: string; value: number; color?: string };
export function GaugePies({ track, value, size, h, outer, band }: { track: Slice[]; value: Slice[]; size: number; h: number; outer: number; band: Band }) {
  return (
        <PieChart width={size} height={h} margin={{ top: 0, right: 0, bottom: 0, left: 0 }}>
          <Pie data={track} dataKey="value" cx={size / 2} cy={outer + 2} startAngle={180} endAngle={0} innerRadius={outer * 0.7} outerRadius={outer} stroke="var(--edge)" strokeWidth={1.5} isAnimationActive={false}>
            {track.map((t) => (
              <Cell key={t.name} fill={t.color} />
            ))}
          </Pie>
          <Pie data={value} dataKey="value" cx={size / 2} cy={outer + 2} startAngle={180} endAngle={0} innerRadius={outer * 0.7} outerRadius={outer} stroke="none" isAnimationActive={false}>
            <Cell fill={BAND_COLOR[band]} />
            <Cell fill="transparent" />
          </Pie>
        </PieChart>
  );
}

export type DeptRow = { dept: string; avg: number; raw: Record<VisualStatus, number> } & Partial<Record<VisualStatus, number>>;
export function DeptBars({ data }: { data: DeptRow[] }) {
  return (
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
  );
}

export function TrendLine({ data }: { data: { date: string; overdue: number }[] }) {
  return (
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
  );
}

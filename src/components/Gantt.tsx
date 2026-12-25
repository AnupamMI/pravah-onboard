"use client";
// Phase Gantt (like AceVector's plan PDF): three lanes, one bar per activity on a week axis,
// colour = status, a teal today marker, and a portalled tooltip per bar. Fits its container — no horizontal scroll.
import { Route } from "lucide-react";
import { useState } from "react";
import { diffDays, formatDate } from "@/lib/dates";
import { daysOverdue } from "@/lib/rules";
import type { Phase, Snapshot, Task } from "@/lib/types";
import { ownerName } from "@/lib/views";
import { AdaptedTag, dueText, TaskTags } from "./TaskList";
import { Tip, TipBody } from "./Tip";
import { Chevron, Collapse, Legend, STATUS_COLOR, STATUS_LABEL, StatusChip, visualStatus } from "./ui";

const MIN = -14;
const MAX = 98; // 16 weeks: 2 before joining + 14 after
const SPAN = MAX - MIN;
const LANES: { phase: Phase; label: string }[] = [
  { phase: "pre", label: "Pre-joining" },
  { phase: "onboarding", label: "Day 1–30 · Onboarding" },
  { phase: "post", label: "Day 30–90 · Post-onboarding" },
];
const pct = (day: number) => ((Math.min(MAX, Math.max(MIN, day)) - MIN) / SPAN) * 100;
// Label column width, shared by rows and the overlay so the today line lines up.
const LABEL_W = "w-[36%] sm:w-60";
const LABEL_LEFT = "left-[36%] sm:left-60";

/** Below ~500px of its own width (container query, so it also works in narrow /demo panes) the bar chart
 *  becomes a compact list grouped by phase: title · status chip · due. */
export function Gantt({ snap, tasks, joining }: { snap: Snapshot; tasks: Task[]; joining: string }) {
  return (
    <div className="@container">
      <div className="hidden @min-[500px]:block">
        <GanttChart snap={snap} tasks={tasks} joining={joining} />
      </div>
      <div className="@min-[500px]:hidden">
        <GanttList snap={snap} tasks={tasks} joining={joining} />
      </div>
    </div>
  );
}

function GanttList({ snap, tasks, joining }: { snap: Snapshot; tasks: Task[]; joining: string }) {
  const today = diffDays(joining, snap.today);
  const current: Phase = today < 1 ? "pre" : today <= 30 ? "onboarding" : "post";
  const [openLanes, setOpenLanes] = useState<Record<string, boolean>>({ [current]: true });
  return (
    <div>
      {LANES.map((lane) => {
        const list = tasks.filter((t) => t.phase === lane.phase).sort((a, b) => a.due_date.localeCompare(b.due_date));
        const done = list.filter((t) => t.status === "completed").length;
        const late = list.filter((t) => visualStatus(t, snap.today) === "overdue").length;
        const open = !!openLanes[lane.phase];
        return (
          <div key={lane.phase} className="border-t-2 border-edge first:border-t-0">
            <button type="button" aria-expanded={open} onClick={() => setOpenLanes((o) => ({ ...o, [lane.phase]: !o[lane.phase] }))} className="flex w-full items-center gap-2 py-3 text-left">
              <Chevron open={open} />
              <span className="min-w-0 flex-1 truncate font-display text-[16px] font-bold">{lane.label}</span>
              {late > 0 && <span className="chip bg-bad-soft">{late} late</span>}
              <span className="meta num shrink-0">{done}/{list.length}</span>
            </button>
            <Collapse open={open}>
              <ul className="pb-3">
                {list.map((t) => (
                  <li key={t.id} className="flex items-center gap-2 border-t-[1.5px] border-line py-2 first:border-t-0">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{t.title}</div>
                      <div className="meta flex flex-wrap items-center gap-2">
                        {dueText(t, snap.today)}
                        {t.origin === "agent_plan_change" && <AdaptedTag task={t} compact />}
                      </div>
                    </div>
                    <StatusChip task={t} today={snap.today} />
                  </li>
                ))}
              </ul>
            </Collapse>
          </div>
        );
      })}
    </div>
  );
}

function GanttChart({ snap, tasks, joining }: { snap: Snapshot; tasks: Task[]; joining: string }) {
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const today = diffDays(joining, snap.today);
  const weeks = Array.from({ length: SPAN / 7 }, (_, i) => MIN / 7 + i); // -2 … 13

  return (
    <div>
      <div className="relative">
        {/* week axis */}
        <div className="flex items-end pb-2">
          <div className={`${LABEL_W} label shrink-0`}>Activity</div>
          <div className="relative h-5 flex-1">
            {weeks.map((w, i) => (
              <span key={w} className={`num absolute -translate-x-1/2 text-[12px] text-fg-2 ${i % 4 === 2 ? "" : "hidden sm:inline"}`} style={{ left: `${pct(w * 7 + 3.5)}%` }}>
                {w < 0 ? `${w}w` : `W${w + 1}`}
              </span>
            ))}
          </div>
        </div>

        {LANES.map((lane) => {
          const list = tasks.filter((t) => t.phase === lane.phase).sort((a, b) => a.start_date.localeCompare(b.start_date) || a.due_date.localeCompare(b.due_date));
          const done = list.filter((t) => t.status === "completed").length;
          const open = !closed[lane.phase];
          return (
            <div key={lane.phase} className="border-t-2 border-edge">
              <button type="button" aria-expanded={open} onClick={() => setClosed((c) => ({ ...c, [lane.phase]: !c[lane.phase] }))} className="flex w-full items-center gap-2 py-2.5 text-left">
                <Chevron open={open} />
                <span className="font-display text-[16px] font-bold">{lane.label}</span>
                <span className="meta num">{done}/{list.length} done</span>
              </button>
              <Collapse open={open}>
                <ul className="pb-3">
                  {list.map((t) => (
                    <GanttRow key={t.id} t={t} snap={snap} joining={joining} />
                  ))}
                </ul>
              </Collapse>
            </div>
          );
        })}

        {/* week grid + today marker (behind the bars; tooltips are portalled above everything) */}
        <div className={`pointer-events-none absolute inset-y-0 right-0 ${LABEL_LEFT}`} aria-hidden>
          {weeks.map((w) => (
            <span key={w} className="absolute top-7 bottom-0 w-px bg-line" style={{ left: `${pct(w * 7)}%` }} />
          ))}
          {today >= MIN && today <= MAX && (
            <span className="absolute top-6 bottom-0 w-[3px] -translate-x-1/2 bg-accent" style={{ left: `${pct(today + 0.5)}%` }}>
              <span className="num absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md border-2 border-edge bg-accent px-1.5 text-[12px] text-accent-fg">Day {today}</span>
            </span>
          )}
        </div>
      </div>
      <div className="mt-4">
        <Legend items={(["completed", "awaiting_verification", "in_progress", "overdue", "not_started"] as const).map((s) => [STATUS_LABEL[s], STATUS_COLOR[s]])} />
      </div>
    </div>
  );
}

function GanttRow({ t, snap, joining }: { t: Task; snap: Snapshot; joining: string }) {
  const activity = snap.activities.find((a) => a.id === t.activity_id);
  const start = diffDays(joining, t.start_date);
  const end = diffDays(joining, t.due_date);
  const v = visualStatus(t, snap.today);
  const left = pct(start);
  const width = Math.max(pct(end + 1) - left, 1);
  return (
    <li className="flex h-8 items-center">
      <div className={`${LABEL_W} flex shrink-0 items-center gap-1 pr-3 text-[14px] text-fg-2`} title={t.title}>
        {t.origin === "agent_plan_change" && <Route className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--agent-journey)" }} strokeWidth={2.5} aria-label="Adapted by the Journey agent" />}
        <span className="truncate">{t.title}</span>
      </div>
      <div className="relative h-full flex-1">
        <Tip
          content={
            <TipBody
              title={t.title}
              lines={[
                `${v === "overdue" ? `Overdue by ${daysOverdue(t, snap.today)} days` : STATUS_LABEL[v]} · due ${formatDate(t.due_date)} (Day ${end})`,
                `Owner: ${ownerName(snap, t)}`,
                t.origin === "agent_plan_change" ? (t.adapted_note ?? "Adapted by the Journey agent") : activity?.what_to_expect,
              ]}
            >
              {(t.mandatory || t.tags.includes("compliance") || t.origin === "agent_plan_change") && (
                <div className="flex flex-wrap gap-1 pt-1 [&_.chip]:border-tip-fg/60 [&_.chip]:bg-transparent [&_.chip]:text-tip-fg">
                  <TaskTags task={t} />
                </div>
              )}
            </TipBody>
          }
        >
          <button
            type="button"
            aria-label={`${t.title}: ${STATUS_LABEL[v]}, due Day ${end}`}
            className="absolute top-1/2 h-4 min-w-2 -translate-y-1/2 rounded-full border-[1.5px] border-edge transition-transform hover:-translate-y-[calc(50%+1px)]"
            style={{ left: `${left}%`, width: `${width}%`, background: STATUS_COLOR[v] }}
          />
        </Tip>
      </div>
    </li>
  );
}

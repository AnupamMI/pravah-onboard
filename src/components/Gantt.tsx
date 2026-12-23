"use client";
// Phase Gantt (like AceVector's plan PDF): three lanes, one bar per activity on a week axis,
// colour = status, a today marker, and a hover card per bar. Fits its container — no horizontal scroll.
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { diffDays, formatDate } from "@/lib/dates";
import { daysOverdue } from "@/lib/rules";
import type { Phase, Snapshot, Task } from "@/lib/types";
import { ownerName } from "@/lib/views";
import { Hover, HoverBody } from "./Hover";
import { TaskTags } from "./TaskList";
import { Legend, STATUS_COLOR, STATUS_LABEL, visualStatus } from "./ui";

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
const LABEL_W = "w-[38%] sm:w-56";
const LABEL_LEFT = "left-[38%] sm:left-56";

export function Gantt({ snap, tasks, joining }: { snap: Snapshot; tasks: Task[]; joining: string }) {
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const today = diffDays(joining, snap.today);
  const weeks = Array.from({ length: SPAN / 7 }, (_, i) => MIN / 7 + i); // -2 … 13

  return (
    <div>
      <div className="relative">
        {/* week axis */}
        <div className="flex items-end pb-1.5">
          <div className={`${LABEL_W} shrink-0 text-[11px] text-fg-3`}>Activity</div>
          <div className="relative h-4 flex-1">
            {weeks.map((w, i) => (
              <span
                key={w}
                className={`absolute -translate-x-1/2 text-[10px] text-fg-3 ${i % 4 === 2 ? "" : "hidden sm:inline"}`}
                style={{ left: `${pct(w * 7 + 3.5)}%` }}
              >
                {w < 0 ? `${w}w` : `W${w + 1}`}
              </span>
            ))}
          </div>
        </div>

        {LANES.map((lane) => {
          const list = tasks.filter((t) => t.phase === lane.phase).sort((a, b) => a.start_date.localeCompare(b.start_date) || a.due_date.localeCompare(b.due_date));
          const done = list.filter((t) => t.status === "completed").length;
          const isClosed = closed[lane.phase];
          return (
            <div key={lane.phase} className="border-t border-line first-of-type:border-t-0">
              <button
                type="button"
                aria-expanded={!isClosed}
                onClick={() => setClosed((c) => ({ ...c, [lane.phase]: !c[lane.phase] }))}
                className="flex w-full items-center gap-2 py-2 text-left"
              >
                <ChevronDown className={`h-3.5 w-3.5 text-fg-3 transition-transform ${isClosed ? "-rotate-90" : ""}`} aria-hidden />
                <span className="text-xs font-semibold">{lane.label}</span>
                <span className="text-[11px] text-fg-3">{done}/{list.length} done</span>
              </button>
              {!isClosed && (
                <ul className="pb-2">
                  {list.map((t) => (
                    <GanttRow key={t.id} t={t} snap={snap} joining={joining} />
                  ))}
                </ul>
              )}
            </div>
          );
        })}

        {/* week grid + today marker overlay */}
        <div className={`pointer-events-none absolute inset-y-0 right-0 ${LABEL_LEFT}`} aria-hidden>
          {weeks.map((w) => (
            <span key={w} className="absolute inset-y-6 w-px bg-line" style={{ left: `${pct(w * 7)}%` }} />
          ))}
          {today >= MIN && today <= MAX && (
            <span className="absolute top-5 bottom-0 w-0.5 rounded bg-accent" style={{ left: `${pct(today + 0.5)}%` }}>
              <span className="absolute -top-5 -translate-x-1/2 whitespace-nowrap rounded bg-accent px-1.5 py-px text-[10px] font-semibold text-accent-fg">
                Today · Day {today}
              </span>
            </span>
          )}
        </div>
      </div>
      <div className="mt-3">
        <Legend items={(["completed", "in_progress", "overdue", "not_started"] as const).map((s) => [STATUS_LABEL[s], STATUS_COLOR[s]])} />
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
  const width = Math.max(pct(end + 1) - left, 0.9);
  const card = (
    <HoverBody
      title={t.title}
      rows={[
        ["Status", <span key="s" style={{ color: STATUS_COLOR[v] === "var(--neutral)" ? undefined : STATUS_COLOR[v] }}>{v === "overdue" ? `Overdue by ${daysOverdue(t, snap.today)}d` : STATUS_LABEL[v]}</span>],
        ["Due", `${formatDate(t.due_date)} (Day ${end})`],
        ["Window", start === end ? `Day ${start}` : `Day ${start} → ${end}`],
        ["Owner", ownerName(snap, t)],
      ]}
    >
      {activity?.what_to_expect && <p>{activity.what_to_expect}</p>}
      <div className="flex flex-wrap gap-1">
        <TaskTags task={t} />
      </div>
    </HoverBody>
  );
  return (
    <li className="flex h-7 items-center">
      <div className={`${LABEL_W} shrink-0 truncate pr-2 text-xs text-fg-2`} title={t.title}>
        {t.title}
      </div>
      <div className="relative h-full flex-1">
        <Hover
          content={card}
          width={280}
          as="span"
          label={`${t.title}: ${STATUS_LABEL[v]}, due Day ${end}`}
          className="absolute top-1/2 block h-3.5 min-w-1.5 -translate-y-1/2 cursor-default rounded-full transition-[filter] hover:brightness-110"
          style={{ left: `${left}%`, width: `${width}%`, background: STATUS_COLOR[v] }}
        >
          {null}
        </Hover>
      </div>
    </li>
  );
}

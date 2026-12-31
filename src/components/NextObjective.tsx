"use client";
// Joiner Home, at the top: the ONE next step (src/lib/nextObjective.ts — rules, from the same urgency logic as
// "This week"), why it's next, when it's due and a "Go" button that opens the task right here; then a compact row of
// summary chips. Calm on purpose: one card, one decision.
import { CalendarClock, CalendarDays, Flag, Gauge, Hourglass, TriangleAlert } from "lucide-react";
import { useRef, useState } from "react";
import { formatDate } from "@/lib/dates";
import { upcoming, visibleMeetings } from "@/lib/meetings";
import { daysToDay90, pickNextObjective } from "@/lib/nextObjective";
import type { Employee, Snapshot } from "@/lib/types";
import type { JoinerSummary } from "@/lib/views";
import { TaskRow } from "./TaskList";

export function NextObjectiveCard({ snap, me, s, onOpenDoc }: { snap: Snapshot; me: Employee; s: JoinerSummary; onOpenDoc?: (id: string) => void }) {
  const pick = pickNextObjective(s.tasks, snap.today);
  const [open, setOpen] = useState(false);
  const detail = useRef<HTMLDivElement>(null);
  const go = () => {
    setOpen(true);
    // After it renders: move focus into the opened task so keyboard users carry on there.
    setTimeout(() => detail.current?.querySelector<HTMLElement>("button, a, [tabindex]")?.focus(), 0);
  };
  return (
    <div id="next-objective" className="space-y-4">
      <div className="card" aria-labelledby="next-objective-title">
        <div className="flex flex-wrap items-start gap-4">
          <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-[10px] border-2 border-edge ${pick?.kind === "overdue" ? "bg-bad-soft" : "bg-accent-soft"}`} style={{ boxShadow: "2px 2px 0 var(--shadow-ink)" }} aria-hidden>
            {pick?.kind === "overdue" ? <TriangleAlert className="h-5 w-5" /> : <Flag className="h-5 w-5" />}
          </span>
          <div className="min-w-0 basis-[calc(100%-60px)] sm:flex-1 sm:basis-0">
            <p className="label">Next objective · Pravah&apos;s pick from your plan</p>
            {pick ? (
              <>
                <h2 id="next-objective-title" tabIndex={-1} className="mt-1 font-display text-[22px] leading-[28px] font-bold">
                  {pick.task.title}
                </h2>
                <p className="mt-1 text-fg-2">
                  <b className="font-semibold text-fg">Why:</b> {pick.why}
                </p>
                <p className="meta mt-1 flex items-center gap-1.5">
                  <CalendarClock className="h-4 w-4" aria-hidden /> Due {formatDate(pick.due)}
                </p>
              </>
            ) : (
              <>
                <h2 id="next-objective-title" tabIndex={-1} className="mt-1 font-display text-[22px] leading-[28px] font-bold">
                  You&apos;re all done
                </h2>
                <p className="mt-1 text-fg-2">Every activity in your 90-day plan is complete or waiting for a confirmation.</p>
              </>
            )}
          </div>
          {pick && !open && (
            <button type="button" className="btn btn-primary min-h-11 w-full shrink-0 px-5 sm:w-auto" onClick={go} aria-label={`Go to task: ${pick.task.title}`}>
              Go to task
            </button>
          )}
        </div>
        {pick && open && (
          <div ref={detail} className="mt-4">
            <ul className="overflow-hidden rounded-[10px] border-2 border-edge bg-surface">
              <TaskRow task={pick.task} snap={snap} me={me} onOpenDoc={onOpenDoc} defaultOpen />
            </ul>
          </div>
        )}
      </div>
      <SummaryChips snap={snap} me={me} s={s} />
    </div>
  );
}

function SummaryChips({ snap, me, s }: { snap: Snapshot; me: Employee; s: JoinerSummary }) {
  const next = upcoming(visibleMeetings(snap, me.id), snap.today)[0];
  const left = daysToDay90(s.day);
  const chips = [
    { icon: Gauge, label: "Progress", value: `${s.progress}%`, tone: "" },
    { icon: TriangleAlert, label: "Overdue", value: String(s.overdue.length), tone: s.overdue.length ? "bg-bad-soft" : "" },
    { icon: CalendarDays, label: "Next meeting", value: next ? `${formatDate(next.date)} · ${next.start_time}` : "None booked", tone: "" },
    { icon: Hourglass, label: "Day 90", value: s.day < 0 ? `${-s.day} days to Day 1` : left ? `in ${left} day${left === 1 ? "" : "s"}` : "Reached", tone: "" },
  ];
  return (
    <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Your onboarding at a glance" data-summary-chips>
      {chips.map((c) => (
        <li key={c.label} className={`flex min-h-[64px] items-center gap-3 rounded-[12px] border-2 border-edge px-3 py-2.5 ${c.tone || "bg-surface"}`} style={{ boxShadow: "2px 2px 0 var(--shadow-ink)" }}>
          <c.icon className="h-[18px] w-[18px] shrink-0 text-accent-text" aria-hidden />
          <span className="min-w-0">
            <span className="meta block">{c.label}</span>
            <span className="num block truncate font-semibold">{c.value}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

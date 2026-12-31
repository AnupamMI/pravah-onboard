"use client";
// The journey's Map | Table views, and the pieces the game-style map (src/components/WorldMap.tsx) shares: the stop
// and mystery-box popovers, the rewards and the stop styles. The map itself is the mini-map that opens the full
// world map — for the joiner and, view-only, for their manager and HR. The table stays the accessible alternative.
import { Check, CircleDashed, Circle, Flag, Loader, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { CERTIFICATE, WELCOME_KIT } from "@/data/milestoneRewards";
import { mapTip } from "@/lib/pastCohort";
import { formatDate } from "@/lib/dates";
import { journeyViewKey, journeyViews, STOP_LABEL, type MapBox, type StopState } from "@/lib/journeyMap";
import type { JourneyRow } from "@/lib/journeyView";
import type { Employee, Snapshot } from "@/lib/types";
import { JourneyTable } from "./FirstNinetyDays";
import { useRememberedTab } from "./ui";
import { MiniMap } from "./WorldMap";

/** prefers-reduced-motion, live. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

/** Map | Table. Joiners start on the map, managers and HR on the table; the choice is remembered. "Map" is the
 *  mini-map, which opens the full game-style map. */
export function JourneyViews({ snap, joiner, viewer, onOpenDoc, only }: { snap: Snapshot; joiner: Employee; viewer: Employee; onOpenDoc?: (id: string) => void; /** One view, no toggle (the joiner page shows the map on Home and the table under Learn). */ only?: "map" | "table" }) {
  const self = viewer.id === joiner.id;
  const [remembered, setView] = useRememberedTab(journeyViewKey(self), journeyViews(self));
  if (only) return <div data-journey-view={only}>{only === "map" ? <MiniMap snap={snap} joiner={joiner} viewer={viewer} onOpenDoc={onOpenDoc} /> : <JourneyTable snap={snap} joiner={joiner} viewer={viewer} onOpenDoc={onOpenDoc} />}</div>;
  const view = remembered;
  const tabs = [
    { id: "map" as const, label: "Map" },
    { id: "table" as const, label: "Table" },
  ];
  const move = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = view === "map" ? "table" : "map";
    setView(next);
    document.getElementById(`journey-view-${next}`)?.focus();
  };
  return (
    <div data-journey-view={view}>
      <div role="tablist" aria-label="Show the journey as" className="mb-4 inline-flex rounded-[12px] border-2 border-edge bg-surface-2 p-1" onKeyDown={move}>
        {tabs.map((t) => (
          <button
            key={t.id}
            id={`journey-view-${t.id}`}
            type="button"
            role="tab"
            aria-selected={view === t.id}
            aria-controls="journey-view-panel"
            tabIndex={view === t.id ? 0 : -1}
            onClick={() => setView(t.id)}
            className={`min-h-9 rounded-[8px] border-2 px-4 text-[14px] font-semibold ${view === t.id ? "border-edge bg-raised shadow-[2px_2px_0_var(--shadow-ink)]" : "border-transparent text-fg-2 hover:text-fg"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div id="journey-view-panel" role="tabpanel" aria-labelledby={`journey-view-${view}`}>
        {view === "map" ? <MiniMap snap={snap} joiner={joiner} viewer={viewer} onOpenDoc={onOpenDoc} /> : <JourneyTable snap={snap} joiner={joiner} viewer={viewer} onOpenDoc={onOpenDoc} />}
      </div>
    </div>
  );
}

export const STOP_STYLE: Record<StopState, { cls: string; icon: typeof Check }> = {
  verified: { cls: "bg-ok text-accent-fg", icon: Check },
  completed: { cls: "bg-ok text-accent-fg", icon: Check },
  in_progress: { cls: "bg-accent text-accent-fg", icon: Loader },
  overdue: { cls: "bg-bad text-accent-fg", icon: Flag },
  not_started: { cls: "bg-surface text-fg-2", icon: Circle },
  ahead: { cls: "bg-surface text-fg-3 opacity-60", icon: CircleDashed },
};

/** A stop's popover: what to expect, the AI line (only when live), status, due date and the task. Used by the
 *  world map (src/components/WorldMap.tsx). */
export function StopDetails({ row, state, self, onOpenTask, extra }: { row: JourneyRow; state: StopState; self: boolean; onOpenTask: (id: string) => void; extra?: React.ReactNode }) {
  const due = row.due_date ? formatDate(row.due_date) : null;
  return (
    <div className="space-y-2 text-[14px]">
      <div className="font-semibold">{row.title}</div>
      <div className="meta">{row.timing}{due ? ` · due ${due}` : ""}</div>
      {extra}
      <p className="text-fg-2">{row.what}</p>
      {row.ai && (
        <p className="flex items-start gap-1.5">
          <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-text" aria-hidden />
          <span>
            <span className="font-semibold">What Pravah&apos;s AI does: </span>
            {row.ai}
          </span>
        </p>
      )}
      <p>
        <span className={`chip ${state === "overdue" ? "bg-bad-soft text-bad" : state === "completed" || state === "verified" ? "bg-ok-soft" : state === "in_progress" ? "bg-accent-soft" : "bg-neutral-soft"}`}>{STOP_LABEL[state]}</span>
      </p>
      {row.task_id && (
        <button type="button" className="btn btn-sm" onClick={() => onOpenTask(row.task_id!)}>
          Open {self ? "your" : "the"} task
        </button>
      )}
    </div>
  );
}

/** A mystery box's popover: the reward when open, else what's still to do. Used by the world map. */
export function BoxDetails({ box, open, missing, snap, joiner }: { box: MapBox; open: boolean; missing: string[]; snap: Snapshot; joiner: Employee }) {
  return (
    <div className="space-y-2 text-[14px]">
      <div className="font-semibold">Mystery box · {box.label}</div>
      {open ? (
        <Reward box={box} snap={snap} joiner={joiner} />
      ) : (
        <>
          <p className="text-fg-2">It opens when these are done:</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {missing.slice(0, 6).map((m) => (
              <li key={m}>{m}</li>
            ))}
            {missing.length > 6 && <li>…and {missing.length - 6} more</li>}
          </ul>
        </>
      )}
    </div>
  );
}

function Reward({ box, snap, joiner }: { box: MapBox; snap: Snapshot; joiner: Employee }) {
  if (box.reward === "tip") {
    const tip = mapTip(joiner.designation, joiner.department);
    return (
      <blockquote className="border-l-4 border-accent pl-3">
        <p>{tip.source === "pattern" ? "Tip from past joiners: " : ""}“{tip.text}”</p>
        <footer className="meta mt-1" data-tip-source={tip.source}>— {tip.from}</footer>
      </blockquote>
    );
  }
  if (box.reward === "kit")
    return (
      <div>
        <p className="font-semibold">{WELCOME_KIT.title}</p>
        <ul className="mt-1 list-disc pl-5">
          {WELCOME_KIT.items.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
        <p className="meta mt-1">{WELCOME_KIT.pickup}</p>
      </div>
    );
  if (box.reward === "cohort") {
    const m = (snap.meetings ?? []).find((x) => x.joiner_id === joiner.id && x.kind === "cohort");
    return m ? (
      <div>
        <p className="font-semibold">{m.title}</p>
        <p>
          {formatDate(m.date)}, {m.start_time}–{m.end_time} · {m.location}
        </p>
        <p className="meta">{m.status === "done" ? "You were there with your cohort." : "Your invite to the CEO's session with your joining cohort."}</p>
      </div>
    ) : (
      <p>Your invite to the CEO&apos;s Week-4 session with your joining cohort.</p>
    );
  }
  const m90 = snap.tasks.find((t) => t.id === `${joiner.id}__milestone90`);
  return (
    <div className="rounded-[10px] border-2 border-edge bg-raised p-3 text-center">
      <p className="text-[12px] font-bold tracking-wide uppercase">{CERTIFICATE.title}</p>
      <p className="mt-1 font-display text-[18px] font-bold">{joiner.name}</p>
      <p>completed AceVector&apos;s 90-day onboarding{m90?.completed_at ? ` on ${formatDate(m90.completed_at.slice(0, 10))}` : ""}.</p>
      <p className="meta mt-1">{CERTIFICATE.note}</p>
    </div>
  );
}

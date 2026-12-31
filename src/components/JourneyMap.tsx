"use client";
// "Journey map" — the same 22 activities as the journey table, as a winding path through AceVector's four stages,
// with a "You are here" marker and four mystery boxes that open when their milestone's activities are done.
// Front-end only: every state comes from the joiner's tasks (src/lib/journeyMap.ts). The table stays the accessible
// alternative (Map | Table toggle).
import { BadgeCheck, Check, CircleDashed, Circle, Flag, Gift, Loader, Lock, MapPin, Sparkles, Trophy } from "lucide-react";
import { useEffect, useState } from "react";
import { CERTIFICATE, WELCOME_KIT } from "@/data/milestoneRewards";
import { mapTip } from "@/lib/pastCohort";
import { formatDate, journeyDay } from "@/lib/dates";
import { boxState, desktopPoints, edgeAlign, hereAfter, herePoint, journeyViewKey, journeyViews, MAP_STAGES, mapMotion, mapNodes, mobilePoints, pathThrough, STOP_LABEL, stopState, type MapBox, type MapNode, type StopState } from "@/lib/journeyMap";
import { journeyRows, youAreHere, type JourneyRow } from "@/lib/journeyView";
import type { Employee, Snapshot } from "@/lib/types";
import { JourneyTable } from "./FirstNinetyDays";
import { TaskRow } from "./TaskList";
import { Pop } from "./Tip";
import { Modal, useRememberedTab } from "./ui";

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

/** Map | Table. Joiners start on the map, managers and HR on the table; the choice is remembered. */
export function JourneyViews({ snap, joiner, viewer, onOpenDoc, only }: { snap: Snapshot; joiner: Employee; viewer: Employee; onOpenDoc?: (id: string) => void; /** One view, no toggle (the joiner page shows the map on Home and the table under Learn). */ only?: "map" | "table" }) {
  const self = viewer.id === joiner.id;
  const [remembered, setView] = useRememberedTab(journeyViewKey(self), journeyViews(self));
  if (only) return <div data-journey-view={only}>{only === "map" ? <JourneyMap snap={snap} joiner={joiner} viewer={viewer} onOpenDoc={onOpenDoc} /> : <JourneyTable snap={snap} joiner={joiner} viewer={viewer} onOpenDoc={onOpenDoc} />}</div>;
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
        {view === "map" ? <JourneyMap snap={snap} joiner={joiner} viewer={viewer} onOpenDoc={onOpenDoc} /> : <JourneyTable snap={snap} joiner={joiner} viewer={viewer} onOpenDoc={onOpenDoc} />}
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

export function JourneyMap({ snap, joiner, viewer, onOpenDoc }: { snap: Snapshot; joiner: Employee; viewer: Employee; onOpenDoc?: (id: string) => void }) {
  const rows = journeyRows(joiner, snap.tasks, snap.activities, snap.today);
  const here = youAreHere(joiner, snap.today);
  const day = joiner.joining_date ? journeyDay(joiner.joining_date, snap.today) : -Infinity;
  const nodes = mapNodes();
  const at = hereAfter(nodes, rows, day);
  const motion = mapMotion(useReducedMotion());
  const [taskId, setTaskId] = useState<string | null>(null);
  const task = taskId ? snap.tasks.find((t) => t.id === taskId) : undefined;
  const self = viewer.id === joiner.id;
  const desk = desktopPoints(nodes.length);
  const mob = mobilePoints(nodes.length);

  // ←/→ (and ↑/↓) move between stops and boxes along the path; Home/End jump to the ends.
  const onKey = (i: number) => (e: React.KeyboardEvent) => {
    const n = e.key === "ArrowRight" || e.key === "ArrowDown" ? i + 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? nodes.length - 1 : null;
    if (n === null) return;
    e.preventDefault();
    // Both layouts are in the DOM; focus the one that is visible.
    const root = (e.currentTarget as HTMLElement).closest("[data-map-root]");
    const j = (n + nodes.length) % nodes.length;
    const target = [...(root?.querySelectorAll<HTMLElement>(`[data-map-i="${j}"]`) ?? [])].find((el) => el.offsetParent !== null);
    target?.focus();
  };

  const nodeProps = (node: MapNode, i: number) => ({ node, i, rows, snap, joiner, self, onOpenTask: setTaskId, onKey: onKey(i), animate: motion.boxAnimation });

  const ALIGN = { start: "-translate-x-[14px] items-start", center: "-translate-x-1/2 items-center", end: "-translate-x-[calc(100%-14px)] items-end" } as const;
  const marker = (pts: { x: number; y: number }[], W: number, H: number) => {
    const p = herePoint(pts, at);
    return (
      <div className={`pointer-events-none absolute z-20 flex -translate-y-full flex-col ${ALIGN[edgeAlign(p.x)]}`} style={{ left: `${(p.x / W) * 100}%`, top: `${(p.y / H) * 100}%` }} data-here-marker>
        <span className="contents">
          {/* The chip rides above the stage labels; a short stalk joins it to the pin. */}
          <span className="chip bg-accent whitespace-nowrap text-accent-fg">You are here{here ? ` · ${here.label}` : ""}</span>
          <span className={`h-8 w-[2px] bg-accent ${{ start: "ml-[13px]", center: "", end: "mr-[13px]" }[edgeAlign(p.x)]}`} aria-hidden />
          <span className="relative grid h-7 w-7 place-items-center">
            {motion.pulse && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-50 motion-reduce:hidden" data-pulse />}
            <MapPin className="relative h-7 w-7 fill-accent text-accent-fg" aria-hidden />
          </span>
        </span>
      </div>
    );
  };

  return (
    <div data-map-root>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <h3 className="text-[19px] leading-[26px] font-semibold">{self ? "Your" : `${joiner.name.split(" ")[0]}'s`} journey map</h3>
        <p className="sr-only">
          {nodes.length} stops along the path, in plan order. Use the arrow keys to move between them and Enter to open one. The Table view lists the same activities.
          {here ? ` You are on ${here.label}.` : ""}
        </p>
      </div>

      {/* Wide screens: rows that wind left and right. */}
      <div className="hidden rounded-[14px] border-2 border-edge bg-surface-2 p-3 md:block" data-map-layout="desktop">
        <div className="relative w-full" style={{ aspectRatio: `${1000} / ${desk.height}` }}>
          <svg viewBox={`0 0 1000 ${desk.height}`} className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
            <path d={pathThrough(desk.points)} fill="none" stroke="var(--edge)" strokeWidth="3" strokeDasharray="2 10" strokeLinecap="round" />
          </svg>
          {MAP_STAGES.map((st) => {
            const i = nodes.findIndex((n) => n.stage === st.id);
            const p = desk.points[i];
            return (
              <span key={st.id} className={`absolute z-10 -translate-y-[58px] rounded-[8px] border-2 border-edge bg-raised px-2 py-0.5 text-[12px] font-bold whitespace-nowrap ${{ start: "-translate-x-[18px]", center: "-translate-x-1/2", end: "-translate-x-[calc(100%-18px)]" }[edgeAlign(p.x)]}`} style={{ left: `${(p.x / 1000) * 100}%`, top: `${(p.y / desk.height) * 100}%` }}>
                {st.label}
              </span>
            );
          })}
          {nodes.map((n, i) => {
            const p = desk.points[i];
            return (
              <div key={i} className="absolute z-10 flex w-[120px] -translate-x-1/2 -translate-y-[18px] flex-col items-center" style={{ left: `${(p.x / 1000) * 100}%`, top: `${(p.y / desk.height) * 100}%` }}>
                <MapNodeButton {...nodeProps(n, i)} />
                <NodeCaption node={n} rows={rows} />
              </div>
            );
          })}
          {marker(desk.points, 1000, desk.height)}
        </div>
      </div>

      {/* Narrow screens: the path runs down, names beside it. */}
      <div className="rounded-[14px] border-2 border-edge bg-surface-2 p-3 md:hidden" data-map-layout="mobile">
        <div className="relative" style={{ height: mob.height }}>
          <svg viewBox={`0 0 72 ${mob.height}`} width="72" height={mob.height} className="absolute top-0 left-0" aria-hidden>
            <path d={pathThrough(mob.points)} fill="none" stroke="var(--edge)" strokeWidth="3" strokeDasharray="2 9" strokeLinecap="round" />
          </svg>
          {nodes.map((n, i) => {
            const p = mob.points[i];
            const stageStart = nodes.findIndex((x) => x.stage === n.stage) === i;
            return (
              <div key={i} className="absolute right-0 left-0 flex items-center" style={{ top: p.y - 18, height: 36 }}>
                <span className="absolute" style={{ left: p.x - 18 }}>
                  <MapNodeButton {...nodeProps(n, i)} />
                </span>
                <span className="ml-[84px] min-w-0">
                  {stageStart && <span className="block text-[11px] font-bold tracking-wide text-accent-text uppercase">{MAP_STAGES.find((s) => s.id === n.stage)?.label}</span>}
                  <NodeCaption node={n} rows={rows} inline />
                </span>
              </div>
            );
          })}
          {at >= -1 && (
            <div className="pointer-events-none absolute z-20" style={{ top: at < 0 ? 0 : mob.points[at].y + MOBILE_HALF, left: 2 }} data-here-marker-mobile>
              <span className="chip bg-accent text-accent-fg">
                <MapPin className="h-3.5 w-3.5" aria-hidden /> You are here{here ? ` · ${here.label}` : ""}
              </span>
            </div>
          )}
        </div>
      </div>

      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[13px]" aria-label="Map legend">
        {(["completed", "verified", "in_progress", "overdue", "not_started", "ahead"] as StopState[]).map((s) => {
          const I = STOP_STYLE[s].icon;
          return (
            <li key={s} className="flex items-center gap-1.5">
              <span className={`relative grid h-5 w-5 place-items-center rounded-full border-[1.5px] border-edge ${STOP_STYLE[s].cls}`}>
                <I className="h-3 w-3" aria-hidden />
              </span>
              {STOP_LABEL[s]}
              {s === "verified" && <BadgeCheck className="h-3.5 w-3.5 text-ok" aria-hidden />}
            </li>
          );
        })}
        <li className="flex items-center gap-1.5">
          <Lock className="h-4 w-4" aria-hidden /> Mystery box: opens when its milestone is done
        </li>
      </ul>

      {task && (
        <Modal title={task.title} onClose={() => setTaskId(null)}>
          <ul className="rounded-[12px] border-2 border-edge">
            <TaskRow task={task} snap={snap} me={viewer} onOpenDoc={onOpenDoc} defaultOpen />
          </ul>
        </Modal>
      )}
    </div>
  );
}
const MOBILE_HALF = 22;

function NodeCaption({ node, rows, inline = false }: { node: MapNode; rows: JourneyRow[]; inline?: boolean }) {
  const text = node.kind === "stop" ? rows.find((r) => r.key === node.key)!.title : node.kind === "box" ? node.box.label : "Day 90 · Finish";
  return <span className={`${inline ? "block truncate text-[14px]" : "mt-1 line-clamp-2 text-center text-[12px] leading-[15px]"} ${node.kind === "stop" ? "" : "font-semibold"}`}>{text}</span>;
}

interface NodeProps {
  node: MapNode;
  i: number;
  rows: JourneyRow[];
  snap: Snapshot;
  joiner: Employee;
  self: boolean;
  onOpenTask: (id: string) => void;
  onKey: (e: React.KeyboardEvent) => void;
  animate: boolean;
}

function MapNodeButton(p: NodeProps) {
  if (p.node.kind === "stop") return <StopButton {...p} row={p.rows.find((r) => r.key === (p.node as { key: string }).key)!} />;
  if (p.node.kind === "box") return <BoxButton {...p} box={p.node.box} />;
  return (
    <button type="button" data-map-i={p.i} onKeyDown={p.onKey} className="grid h-10 w-10 place-items-center rounded-[10px] border-2 border-edge bg-raised shadow-[2px_2px_0_var(--shadow-ink)]" aria-label="Day 90: the finish" data-node="finish">
      <Trophy className="h-5 w-5 text-accent-text" aria-hidden />
    </button>
  );
}

function StopButton({ row, i, snap, self, onOpenTask, onKey }: NodeProps & { row: JourneyRow }) {
  const state = stopState(row, snap.today);
  const st = STOP_STYLE[state];
  const Icon = st.icon;
  const due = row.due_date ? formatDate(row.due_date) : null;
  return (
    <Pop
      label={`${row.title}: ${STOP_LABEL[state]}`}
      trigger={
        <button type="button" data-map-i={i} onKeyDown={onKey} className={`relative grid h-9 w-9 place-items-center rounded-full border-2 border-edge shadow-[2px_2px_0_var(--shadow-ink)] ${st.cls}`} data-node="stop" data-key={row.key} data-state={state} aria-label={`${row.title}: ${STOP_LABEL[state]}${due ? `, due ${due}` : ""}`}>
          <Icon className="h-4 w-4" aria-hidden />
          {state === "verified" && (
            <span className="absolute -top-1.5 -right-1.5 grid h-4 w-4 place-items-center rounded-full border-[1.5px] border-edge bg-raised">
              <BadgeCheck className="h-3 w-3 text-ok" aria-hidden />
            </span>
          )}
        </button>
      }
    >
      <StopDetails row={row} state={state} self={self} onOpenTask={onOpenTask} />
    </Pop>
  );
}

/** A stop's popover: what to expect, the AI line (only when live), status, due date and the task. Shared with the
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

function BoxButton({ box, i, rows, snap, joiner, onKey, animate }: NodeProps & { box: MapBox }) {
  const { open, missing } = boxState(box, rows);
  return (
    <Pop
      label={`Mystery box, ${box.label}: ${open ? "open" : "locked"}`}
      trigger={
        <button
          type="button"
          data-map-i={i}
          onKeyDown={onKey}
          className={`grid h-10 w-10 place-items-center rounded-[10px] border-2 border-edge shadow-[2px_2px_0_var(--shadow-ink)] ${open ? `bg-accent-soft text-accent-text ${animate ? "box-open" : ""}` : "bg-surface text-fg-3"}`}
          data-node="box"
          data-box={box.id}
          data-open={open ? "true" : "false"}
          aria-label={`Mystery box, ${box.label}: ${open ? "open — see what's inside" : `locked, ${missing.length} ${missing.length === 1 ? "activity" : "activities"} to go`}`}
        >
          {open ? <Gift className="h-5 w-5" aria-hidden /> : <Lock className="h-4 w-4" aria-hidden />}
        </button>
      }
    >
      <BoxDetails box={box} open={open} missing={missing} snap={snap} joiner={joiner} />
    </Pop>
  );
}

/** A mystery box's popover: the reward when open, else what's still to do. Shared with the world map. */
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

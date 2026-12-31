"use client";
// "Your first 90 days": the welcome, the four pillars, AceVector's reference plan as this joiner's table (timeline,
// status, "You are here", what Pravah's AI does — live rows only), and "By Day 90, you will…". Rules only
// (src/lib/journeyView.ts). Shown at the top of /joiner, and in a modal from the manager's joiner card and HR's
// person panel.
import { BadgeCheck, Building2, Hammer, Map as MapIcon, Rocket, Sparkles, Users } from "lucide-react";
import { Fragment, useState } from "react";
import { byDay90, journeyRows, PHASE_BAND, TIMELINE, youAreHere, type JourneyRow, type StatusChip } from "@/lib/journeyView";
import type { Employee, Phase, Snapshot } from "@/lib/types";
import { JourneyViews } from "./JourneyMap";
import { MiniMap } from "./WorldMap";
import { TaskRow } from "./TaskList";
import { Tip, TipBody } from "./Tip";
import { Modal, Section } from "./ui";

const first = (name: string) => name.split(" ")[0];

const PILLARS = [
  { icon: Building2, title: "Understand the business", text: "How AceVector works, what it sells and why it matters." },
  { icon: Users, title: "Connect with your people", text: "Your manager, your buddy, your team and who to ask." },
  { icon: Hammer, title: "Build your role", text: "Learning, hands-on practice and clear goals." },
  { icon: Rocket, title: "Contribute and make an impact", text: "Own your work and see the difference it makes." },
];

/** Joiner page: the whole welcome section. */
export function FirstNinetyDays({ snap, me, onOpenDoc, only }: { snap: Snapshot; me: Employee; onOpenDoc?: (id: string) => void; /** "map": Home shows the map only (the table is under Learn › 90-day journey). */ only?: "map" | "table" }) {
  return (
    <Section title="Your first 90 days" subtitle="A clear path to get started and make an impact" icon={MapIcon} info="journey">
      <div className="space-y-8" data-first-90>
        <div className="panel border-2 border-edge bg-accent-soft px-5 py-5 sm:px-6">
          <h3 className="font-display text-[26px] leading-[32px] font-bold sm:text-[30px] sm:leading-[36px]">{first(me.name)}, welcome aboard!</h3>
          <p className="mt-1 text-[17px] font-semibold">Your first 90 days: a clear path to get started and make an impact</p>
          <p className="mt-3 max-w-3xl text-fg-2">
            These 90 days help you understand the business, connect with the right people and build the context you need. You&apos;ll learn through training, hands-on exposure and regular
            connects with your manager and buddy — with the support, clarity and confidence to contribute sooner.
          </p>
        </div>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="The four pillars of your first 90 days">
          {PILLARS.map((p, i) => (
            <li key={p.title} className="flex items-start gap-3 rounded-[12px] border-2 border-edge bg-surface p-4" style={{ boxShadow: "3px 3px 0 var(--shadow-ink)" }}>
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[10px] border-2 border-edge bg-accent-soft text-accent-text">
                <p.icon className="h-5 w-5" aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="meta block">Step {i + 1}</span>
                <span className="block font-semibold">{p.title}</span>
                <span className="meta block">{p.text}</span>
              </span>
            </li>
          ))}
        </ul>
        {/* Home: the mini-map (M or a click opens the full map, with a Table tab); elsewhere the map / table views. */}
        {only === "map" ? <MiniMap snap={snap} joiner={me} viewer={me} onOpenDoc={onOpenDoc} /> : <JourneyViews snap={snap} joiner={me} viewer={me} onOpenDoc={onOpenDoc} only={only} />}
        <ByDay90 snap={snap} joiner={me} />
      </div>
    </Section>
  );
}

/** Manager's joiner card / HR's person panel: the table and the outcomes in a modal. */
export function FirstNinetyDaysButton({ snap, viewer, joiner, className = "" }: { snap: Snapshot; viewer: Employee; joiner: Employee; className?: string }) {
  const [open, setOpen] = useState(false);
  if (!joiner.joining_date) return null;
  return (
    <>
      <button type="button" className={`btn ${className}`} onClick={() => setOpen(true)}>
        <MapIcon className="h-4 w-4" aria-hidden /> First 90 days
      </button>
      {open && (
        <Modal title={`${joiner.name}'s first 90 days`} onClose={() => setOpen(false)}>
          <div className="space-y-8">
            <JourneyViews snap={snap} joiner={joiner} viewer={viewer} />
            <ByDay90 snap={snap} joiner={joiner} self={viewer.id === joiner.id} />
          </div>
        </Modal>
      )}
    </>
  );
}

const CHIP_TINT: Record<StatusChip["kind"], string> = { completed: "bg-ok-soft", in_progress: "bg-accent-soft", not_started: "bg-neutral-soft", not_needed: "bg-neutral-soft" };
const BAR: Record<StatusChip["kind"] | "overdue", string> = { completed: "var(--ok)", in_progress: "var(--accent)", not_started: "var(--neutral)", not_needed: "var(--neutral)", overdue: "var(--bad)" };

function Chips({ s }: { s: StatusChip }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <span className={`chip ${CHIP_TINT[s.kind]}`} data-status={s.kind}>
        {s.label}
      </span>
      {s.awaiting && <span className="chip bg-warn-soft">Awaiting confirmation</span>}
      {s.verified && (
        <span className="chip bg-ok-soft" data-verified>
          <BadgeCheck className="h-3.5 w-3.5" aria-hidden /> Verified
        </span>
      )}
      {s.overdue && (
        <span className="chip bg-bad-soft font-semibold text-bad" data-overdue>
          Overdue
        </span>
      )}
    </span>
  );
}

export function JourneyTable({ snap, joiner, viewer, onOpenDoc }: { snap: Snapshot; joiner: Employee; viewer: Employee; onOpenDoc?: (id: string) => void }) {
  const rows = journeyRows(joiner, snap.tasks, snap.activities, snap.today);
  const here = youAreHere(joiner, snap.today);
  const [taskId, setTaskId] = useState<string | null>(null);
  const task = taskId ? snap.tasks.find((t) => t.id === taskId) : undefined;
  const phases: Phase[] = ["pre", "onboarding", "post"];
  const self = viewer.id === joiner.id;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <h3 className="text-[19px] leading-[26px] font-semibold">The complete journey from pre-joining to Day 90</h3>
        {here && (
          <span className="chip bg-accent font-semibold text-accent-fg" data-you-are-here-label>
            You are here · {here.label}
          </span>
        )}
      </div>
      <div className="overflow-x-auto rounded-[12px] border-2 border-edge" tabIndex={0} aria-label="Journey table (scrolls sideways on small screens)">
        <table className="w-full min-w-[960px] border-collapse text-left text-[14px]">
          <caption className="sr-only">
            {self ? "Your" : `${joiner.name}'s`} 90-day journey: each activity, what to expect, what Pravah&apos;s AI does, when it happens and its status.{here ? ` You are on ${here.label}.` : ""}
          </caption>
          <thead>
            <tr className="bg-surface-2">
              <th scope="col" className="sticky left-0 z-10 w-[24%] bg-surface-2 px-3 py-2 font-semibold md:static">Activity</th>
              <th scope="col" className="w-[19%] px-3 py-2 font-semibold">What to expect</th>
              <th scope="col" className="w-[19%] px-3 py-2 font-semibold">What Pravah&apos;s AI does</th>
              {TIMELINE.map((c) => (
                <th key={c.id} scope="col" className={`px-1 py-2 text-center text-[12px] font-semibold ${here?.column === c.id ? "bg-accent text-accent-fg" : ""}`} data-col={c.id} data-here={here?.column === c.id ? "" : undefined}>
                  {c.label}
                  {here?.column === c.id && <span className="sr-only"> (you are here)</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {phases.map((ph) => (
              <Fragment key={ph}>
                <tr className="border-t-2 border-edge bg-raised">
                  <th scope="colgroup" colSpan={3 + TIMELINE.length} className="px-3 py-1.5 text-[13px] font-bold tracking-wide uppercase">
                    {PHASE_BAND[ph].label} <span className="meta font-normal normal-case">· {PHASE_BAND[ph].when}</span>
                  </th>
                </tr>
                {rows
                  .filter((r) => r.phase === ph)
                  .map((r) => (
                    <JourneyTr key={r.key} r={r} here={here?.column ?? null} onOpen={r.task_id ? () => setTaskId(r.task_id) : null} />
                  ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <p className="meta mt-2">Bars show when each activity happens; their colour is its status. Pick an activity to open it.</p>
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

function JourneyTr({ r, here, onOpen }: { r: JourneyRow; here: string | null; onOpen: (() => void) | null }) {
  const color = r.status.overdue ? BAR.overdue : BAR[r.status.kind];
  return (
    <tr className="border-t-[1.5px] border-line align-top" data-row={r.key}>
      <th scope="row" className="sticky left-0 z-10 bg-surface px-3 py-2.5 font-normal shadow-[1.5px_0_0_var(--hairline)] md:static md:shadow-none">
        {onOpen ? (
          <button type="button" onClick={onOpen} className="text-left font-semibold text-accent-text underline-offset-2 hover:underline">
            {r.title}
          </button>
        ) : (
          <span className="font-semibold">{r.title}</span>
        )}
        <span className="meta mt-0.5 block">{r.timing}</span>
        <span className="mt-1.5 block">
          <Chips s={r.status} />
        </span>
      </th>
      <td className="px-3 py-2.5 text-fg-2">{r.what}</td>
      <td className="px-3 py-2.5" data-ai={r.ai ? "" : undefined}>
        {r.ai ? (
          <span className="flex items-start gap-1.5">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-text" aria-hidden />
            <span>{r.ai}</span>
          </span>
        ) : (
          <span className="text-fg-3" aria-label="Nothing yet">
            —
          </span>
        )}
      </td>
      {TIMELINE.map((c, i) => {
        const on = r.columns.includes(c.id);
        const prevOn = i > 0 && r.columns.includes(TIMELINE[i - 1].id);
        const nextOn = i < TIMELINE.length - 1 && r.columns.includes(TIMELINE[i + 1].id);
        return (
          <td key={c.id} className={`relative px-0 py-2.5 ${here === c.id ? "bg-accent-soft" : ""}`} aria-hidden>
            {on && (
              <span
                className={`absolute top-3 h-3 border-y-[1.5px] border-edge ${prevOn ? "left-0" : "left-1.5 rounded-l-full border-l-[1.5px]"} ${nextOn ? "right-0" : "right-1.5 rounded-r-full border-r-[1.5px]"}`}
                style={{ background: color }}
              />
            )}
          </td>
        );
      })}
    </tr>
  );
}

function Ring({ pct, label }: { pct: number; label: string }) {
  const r = 18;
  const c = 2 * Math.PI * r;
  return (
    <svg width="48" height="48" viewBox="0 0 48 48" role="img" aria-label={`${label}: ${pct}%`} className="shrink-0">
      <circle cx="24" cy="24" r={r} fill="var(--surface)" stroke="var(--hairline)" strokeWidth="6" />
      <circle cx="24" cy="24" r={r} fill="none" stroke="var(--accent)" strokeWidth="6" strokeDasharray={`${(pct / 100) * c} ${c}`} transform="rotate(-90 24 24)" />
      <circle cx="24" cy="24" r={r + 4} fill="none" stroke="var(--edge)" strokeWidth="1.5" />
      <text x="24" y="28" textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--fg)">
        {pct}
      </text>
    </svg>
  );
}

export function ByDay90({ snap, joiner, self = true }: { snap: Snapshot; joiner: Employee; self?: boolean }) {
  const outcomes = byDay90(joiner, snap.tasks);
  return (
    <div>
      <h3 className="mb-3 text-[19px] leading-[26px] font-semibold">By Day 90, {self ? "you" : first(joiner.name)} will…</h3>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="By Day 90 outcomes">
        {outcomes.map((o) => (
          <li key={o.id} data-outcome={o.id}>
            <Tip content={<TipBody title={`${o.label}: ${o.pct}%`} lines={[`${o.done} of ${o.total} activities done (in progress counts half)`, `Built by: ${o.titles.join(", ")}`]} />}>
              <button type="button" className="flex w-full items-center gap-3 rounded-[12px] border-2 border-edge bg-surface p-3 text-left">
                <Ring pct={o.pct} label={o.label} />
                <span className="min-w-0">
                  <span className="block font-semibold">{o.label}</span>
                  <span className="meta block">{o.detail}</span>
                </span>
              </button>
            </Tip>
          </li>
        ))}
      </ul>
    </div>
  );
}

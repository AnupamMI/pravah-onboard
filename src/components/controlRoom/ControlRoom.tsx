"use client";
// HR › AI Control Room: the AI core (Coordinator) with the five agents stitched to it, then the panels.
// Every number: src/lib/controlRoom.ts (agent runs, approvals, ai_calls). Nothing here invents activity —
// the core pulses only while a run is really in progress.
import { ArrowRight, ArrowUpRight, Cpu, Hourglass, Loader2, Play, ShieldCheck, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AiCallRow } from "@/lib/aiAudit";
import { buildControlRoom, GUARDRAILS, type AgentNode, type ControlRoom as Room, type CoreState, type RunMode } from "@/lib/controlRoom";
import type { Employee, Snapshot } from "@/lib/types";
import { ago, PlainSteps, useRunAgents } from "../Agents";
import { Empty, Section } from "../ui";
import { ControlCore, useMedia } from "./ControlCore";

const REPO = "https://github.com/AnupamMI/pravah-onboard/blob/main/";
const NO_RUNS = "No runs yet — press Run agents now";

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function ControlRoom({ snap, me, calls }: { snap: Snapshot; me: Employee; calls: AiCallRow[] }) {
  const now = useNow(10_000);
  const room = useMemo(() => buildControlRoom(snap, me, calls, now), [snap, me, calls, now]);
  const { run, busy, err } = useRunAgents(me);
  // "Working" is real either way: our own run request is in flight, or the latest run has no end yet.
  const state: CoreState = busy ? "working" : room.core.state;
  const label = busy ? "Working…" : room.core.label;
  return (
    <div className="space-y-6">
      <CorePanel room={room} state={state} label={label} now={now} onRun={() => run("manual")} running={busy || room.run?.running === true} err={err} />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <LastRun room={room} now={now} />
        <Waiting room={room} me={me} />
        <CallsToday room={room} />
        <Guardrails />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ the core panel
const NODE_POS: Record<AgentNode["key"], { x: number; y: number }> = {
  risk: { x: 15, y: 20 },
  journey: { x: 15, y: 64 },
  nudge: { x: 85, y: 20 },
  insight: { x: 85, y: 64 },
  triage: { x: 50, y: 89 },
};
const CORE = { x: 50, y: 40 };

const STATUS_TEXT = (n: AgentNode, now: number) =>
  n.status === "idle" ? "Idle · never ran" : `${n.status === "fallback" ? "Fell back to rules" : "Ran"} · ${ago(n.lastAt!, now)}`;

function CorePanel({ room, state, label, now, onRun, running, err }: { room: Room; state: CoreState; label: string; now: number; onRun: () => void; running: boolean; err: string | null }) {
  const wide = useMedia("(min-width: 1024px)");
  const stage = useRef<HTMLDivElement>(null);
  const [stageW, setStageW] = useState(0);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setStageW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [wide]);
  const last = room.run ? ago(room.run.at, now) : null;
  return (
    <section className="cr-panel overflow-hidden rounded-[14px] border-2 border-edge" style={{ boxShadow: "6px 6px 0 var(--shadow-ink)" }} aria-label="AI core and agents">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[var(--cr-line)] px-4 py-3">
        <span className="cr-label">Pravah / AI core</span>
        <span className="cr-label inline-flex items-center gap-1.5" role="status" aria-live="polite">
          <span className={`inline-block h-2 w-2 rounded-full ${state === "attention" ? "bg-[var(--cr-red)]" : state === "working" ? "bg-[var(--cr-fg)]" : "bg-[var(--cr-fg-3)]"}`} aria-hidden />
          <span className="sr-only">AI status: </span>
          {label}
        </span>
        <span className="cr-label ml-auto hidden sm:inline">{last ? `Last run ${last}` : "No runs yet"}</span>
        <button type="button" className="btn-primary btn-sm" onClick={onRun} disabled={running}>
          {running ? <Loader2 className="spin h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
          {running ? "Working…" : "Run agents now"}
        </button>
      </div>
      {err && (
        <p className="px-4 pt-3 text-[14px] font-semibold text-[var(--cr-red)]" role="alert">
          {err}
        </p>
      )}

      {wide ? (
        <div className="relative h-[560px]" ref={stage}>
          <DotGrid />
          <Connectors agents={room.agents} width={stageW} />
          <div className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center" style={{ left: `${CORE.x}%`, top: `${CORE.y}%` }}>
            <ControlCore state={state} label={label} size={CORE_SIZE} />
            <div className="mt-1 text-center">
              <div className="cr-label">00 · Coordinator</div>
              <div className={`cr-num text-[15px] ${state === "attention" ? "text-[var(--cr-red)]" : ""}`}>{label}</div>
            </div>
          </div>
          <ul aria-label="Agents">
            {room.agents.map((a, i) => (
              <li key={a.key} className="absolute w-[232px] -translate-x-1/2 -translate-y-1/2" style={{ left: `${NODE_POS[a.key].x}%`, top: `${NODE_POS[a.key].y}%` }}>
                <Node n={a} i={i} now={now} hasRun={!!room.run} />
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div>
          <div className="flex items-center gap-4 px-4 py-4">
            <ControlCore state={state} label={label} size={104} />
            <div className="min-w-0">
              <div className="cr-label">00 · Coordinator</div>
              <div className={`cr-num text-[17px] ${state === "attention" ? "text-[var(--cr-red)]" : ""}`}>{label}</div>
              <div className="cr-label mt-1 normal-case tracking-normal">{last ? `Last run ${last}` : NO_RUNS}</div>
            </div>
          </div>
          <ul aria-label="Agents" className="border-t border-[var(--cr-line)]">
            {room.agents.map((a, i) => (
              <li key={a.key} className="border-b border-[var(--cr-line)] last:border-b-0">
                <Node n={a} i={i} now={now} hasRun={!!room.run} flat />
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function Node({ n, i, now, hasRun, flat = false }: { n: AgentNode; i: number; now: number; hasRun: boolean; flat?: boolean }) {
  return (
    <div className={flat ? "px-4 py-3" : "cr-node rounded-[10px] px-3 py-2.5"}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="cr-label">{String(i + 1).padStart(2, "0")}</span>
        <span className="font-display text-[15px] font-bold">{n.label}</span>
        <span className={`cr-label ${flat ? "ml-auto" : "w-full"} ${n.status === "fallback" ? "text-[var(--cr-fg)]" : ""}`}>{STATUS_TEXT(n, now)}</span>
      </div>
      <div className={`cr-num mt-1 text-[15px] leading-5 ${n.alert ? "text-[var(--cr-red)]" : ""}`}>{n.value ?? (hasRun ? "Nothing to report yet" : NO_RUNS)}</div>
      <div className="mt-0.5 text-[12px] leading-4 text-[var(--cr-fg-3)]">{n.role}</div>
    </div>
  );
}

const STAGE_H = 560;
const CORE_SIZE = 300;
/** Thin lines from the edge of the core to each agent (in pixels, so they stop at the core instead of crossing it). */
function Connectors({ agents, width }: { agents: AgentNode[]; width: number }) {
  if (!width) return null;
  const cx = (CORE.x / 100) * width;
  const cy = (CORE.y / 100) * STAGE_H;
  const r = CORE_SIZE * 0.47; // just outside the urgent ring
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${width} ${STAGE_H}`} aria-hidden>
      {agents.map((a) => {
        const x = (NODE_POS[a.key].x / 100) * width;
        const y = (NODE_POS[a.key].y / 100) * STAGE_H;
        const d = Math.hypot(x - cx, y - cy) || 1;
        return <line key={a.key} x1={cx + ((x - cx) / d) * r} y1={cy + ((y - cy) / d) * r} x2={x} y2={y} stroke={a.alert ? "var(--cr-red)" : "var(--cr-line-2)"} strokeWidth={a.alert ? 1.5 : 1} strokeDasharray={a.status === "idle" ? "3 4" : undefined} />;
      })}
    </svg>
  );
}

/** Dot-matrix backdrop (an SVG pattern — no gradients). */
function DotGrid() {
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
      <defs>
        <pattern id="cr-dots" width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="1" fill="var(--cr-dot)" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#cr-dots)" />
    </svg>
  );
}

// ------------------------------------------------------------------ panels
const MODE: Record<RunMode, { text: string; tip: string }> = {
  ai: { text: "Used AI", tip: "The AI worded the drafts or the feedback summary; the rules chose every fact." },
  fallback: { text: "Rules fallback", tip: "The AI was off or its reply failed the checks, so ready-made wording was used." },
  rules: { text: "Rules only", tip: "Nothing needed new wording this time." },
};

function Readout({ label, value, sub, red = false }: { label: string; value: string; sub?: string; red?: boolean }) {
  return (
    <div className="min-w-0 border-t-[1.5px] border-line pt-2">
      <div className="label">{label}</div>
      <div className={`cr-num text-[30px] leading-9 ${red ? "text-bad" : ""}`}>{value}</div>
      {sub && <div className="meta">{sub}</div>}
    </div>
  );
}

function LastRun({ room, now }: { room: Room; now: number }) {
  const r = room.run;
  return (
    <Section title="Last run" subtitle="What the agents did, in plain words" icon={Cpu}>
      {!r ? (
        <Empty title="No runs yet">Press “Run agents now” above — the steps appear here.</Empty>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2 text-[14px]">
            <span className="font-semibold">{r.running ? "Running now" : `Finished ${ago(r.at, now)}`}</span>
            <span className={`chip normal-case tracking-normal ${r.mode === "fallback" ? "bg-warn-soft" : "bg-neutral-soft"}`} title={MODE[r.mode].tip}>
              {MODE[r.mode].text}
            </span>
          </div>
          <p className="meta mb-3">{MODE[r.mode].tip}</p>
          {r.steps.length ? <PlainSteps steps={r.steps} /> : <p className="meta">No steps kept for this run.</p>}
        </>
      )}
    </Section>
  );
}

function Waiting({ room, me }: { room: Room; me: Employee }) {
  const w = room.waiting;
  return (
    <Section title="Waiting for a person" subtitle="Suggestions nobody has decided on yet — nothing is sent until someone does" icon={Hourglass}>
      {!room.run && !w.total ? (
        <Empty title="Nothing waiting">{NO_RUNS}</Empty>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4">
            <Readout label="Urgent" value={String(w.urgent)} sub="escalations, arrivals, joiners who need help" red={w.urgent > 0} />
            <Readout label="Can wait" value={String(w.canWait)} sub="everything else" />
          </div>
          <Link href={`/hr?as=${me.id}#approvals`} className="btn btn-sm mt-4 w-fit">
            Open the approval queue <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </>
      )}
    </Section>
  );
}

const msText = (n: number | null) => (n === null ? "—" : n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${n} ms`);

function CallsToday({ room }: { room: Room }) {
  const c = room.calls;
  const total24 = c.spark.reduce((s, n) => s + n, 0);
  return (
    <Section title="AI calls today" subtitle={`From the AI log (ai_calls) · ${c.day} UTC`} icon={Sparkles}>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Readout label="Calls" value={String(c.count)} sub={`+ ${c.cacheHits} cache hits`} />
        <Readout label="Median" value={msText(c.p50)} sub="latency" />
        <Readout label="Fallbacks" value={String(c.fallbacks)} sub="rules answered" />
        <Readout label="Rejected" value={String(c.rejects)} sub="failed the checks" red={c.rejects > 0} />
      </div>
      <div className="mt-4">
        <div className="label mb-1.5">Last 24 h · calls per hour</div>
        {total24 ? <Spark values={c.spark} /> : <p className="meta">No AI calls in the last 24 hours.</p>}
      </div>
    </Section>
  );
}

/** 24 thin bars, one per hour (oldest left). One series in ink — no legend; each bar has its own tooltip. */
function Spark({ values }: { values: number[] }) {
  const max = Math.max(1, ...values);
  const W = 24 * 10;
  const H = 40;
  const peak = values.indexOf(Math.max(...values));
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H + 2}`} className="h-12 w-full" preserveAspectRatio="none" role="img" aria-label={`AI calls per hour, last 24 hours: ${values.reduce((s, n) => s + n, 0)} in total, busiest hour ${values[peak]} calls (${24 - peak} h ago)`}>
        <line x1="0" x2={W} y1={H + 1} y2={H + 1} stroke="var(--line)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        {values.map((v, i) => {
          const h = v ? Math.max(3, (v / max) * H) : 0;
          return (
            <g key={i}>
              <title>{`${24 - i} h ago: ${v} call${v === 1 ? "" : "s"}`}</title>
              <rect x={i * 10} y={0} width={10} height={H + 2} fill="transparent" />
              {v > 0 && <rect x={i * 10 + 1} y={H - h} width={8} height={h} rx={2} fill="var(--fg)" />}
            </g>
          );
        })}
      </svg>
      <figcaption className="meta mt-1 flex justify-between">
        <span>24 h ago</span>
        <span>now</span>
      </figcaption>
    </figure>
  );
}

function Guardrails() {
  return (
    <Section title="Guardrails" subtitle="What the AI can't do — enforced in code, not by prompt" icon={ShieldCheck}>
      <ul className="space-y-2.5">
        {GUARDRAILS.map((g) => (
          <li key={g.text} className="flex items-start gap-2.5 border-t-[1.5px] border-line pt-2.5 text-[14px] leading-5 first:border-t-0 first:pt-0">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" aria-hidden />
            <span className="min-w-0 flex-1">
              {g.text}
              {g.path && (
                <>
                  {" "}
                  <a href={REPO + g.path} target="_blank" rel="noreferrer" className="cr-mono inline-flex items-center gap-0.5 text-[12px] text-accent-text underline underline-offset-2">
                    {g.path.replace(/^src\//, "")}
                    <ArrowUpRight className="h-3 w-3" aria-hidden />
                    <span className="sr-only"> (opens the source on GitHub)</span>
                  </a>
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

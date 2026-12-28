"use client";
// HR › AI Control Room: the AI core (Coordinator) with the five agents stitched to it, then the panels.
// Every number: src/lib/controlRoom.ts (agent runs, approvals, ai_calls). Nothing here invents activity —
// the core pulses only while a run is really in progress.
import { ArrowRight, ArrowUpRight, Cpu, Hourglass, Loader2, Play, ShieldCheck, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AiCallRow } from "@/lib/aiAudit";
import { buildControlRoom, CTA, DOES, GUARDRAILS, NODE_META, type AgentNode, type ControlRoom as Room, type CoreState, type NodeDetail, type RunMode } from "@/lib/controlRoom";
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

/** calls = null while the AI log is still loading: everything from the snapshot shows at once, the AI-call numbers
 *  say "Loading…" in their final places, so nothing moves when they arrive. */
export function ControlRoom({ snap, me, calls }: { snap: Snapshot; me: Employee; calls: AiCallRow[] | null }) {
  const now = useNow(10_000);
  const room = useMemo(() => buildControlRoom(snap, me, calls ?? [], now), [snap, me, calls, now]);
  const loadingCalls = calls === null;
  const { run, busy, err } = useRunAgents(me);
  // "Working" is real either way: our own run request is in flight, or the latest run has no end yet.
  const state: CoreState = busy ? "working" : room.core.state;
  const label = busy ? "Working…" : room.core.label;
  return (
    <div className="space-y-6">
      <CorePanel room={room} state={state} label={label} now={now} onRun={() => run("manual")} running={busy || room.run?.running === true} err={err} loadingCalls={loadingCalls} />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <LastRun room={room} now={now} />
        <Waiting room={room} me={me} />
        <CallsToday room={room} loading={loadingCalls} />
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
  n.status === "loading" ? "Loading…" : n.status === "idle" ? "Idle · never ran" : n.status === "on_demand" ? "On demand" : `${n.status === "fallback" ? "Fell back to rules" : "Ran"} · ${ago(n.lastAt!, now)}`;

// ------------------------------------------------------------------ inspectable node / core (popover + link)
/** Where a popover opens on the wide stage: side nodes open toward the core, Helpdesk upward, the core to its right. */
type Place = "right-top" | "right-bottom" | "left-top" | "left-bottom" | "above" | "right-center";
const NODE_PLACE: Record<AgentNode["key"], Place> = { risk: "right-top", journey: "right-bottom", nudge: "left-top", insight: "left-bottom", triage: "above" };
const PLACE_CLASS: Record<Place, string> = {
  "right-top": "left-full top-0 ml-3",
  "right-bottom": "left-full bottom-0 ml-3",
  "left-top": "right-full top-0 mr-3",
  "left-bottom": "right-full bottom-0 mr-3",
  above: "bottom-full left-1/2 mb-2 -translate-x-1/2",
  "right-center": "left-full top-1/2 ml-3 -translate-y-1/2",
};

/**
 * A node (or the core) that is a real link to where it leads, with a popover about its last run.
 * Desktop: hover or keyboard focus opens the popover; click/Enter follows the link. Phone (touch): the first tap
 * opens the popover; its "Open …" button navigates. Esc closes and keeps focus. The popover stays in the DOM
 * (hidden when closed) and describes the link, so screen readers hear it too.
 */
function Inspectable({ id, title, detail, place, inline = false, children, className = "", style }: { id: string; title: string; detail: NodeDetail; place?: Place; inline?: boolean; children: React.ReactNode; className?: string; style?: React.CSSProperties }) {
  const [open, setOpen] = useState(false);
  const hover = useMedia("(hover: hover) and (pointer: fine)");
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLAnchorElement>(null);
  const pointer = useRef<string>("mouse");
  const wasOpen = useRef(false); // open state when the finger went down (focus opens it before the click arrives)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const popId = `cr-pop-${id}`;
  const show = () => {
    if (timer.current) clearTimeout(timer.current);
    setOpen(true);
  };
  const hideSoon = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(false), 120);
  };
  // Tap/click outside closes (phone).
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const pos = PLACE_CLASS[place ?? "above"];
  return (
    <div
      ref={wrap}
      className={`relative ${className}`}
      style={style}
      onMouseEnter={hover ? show : undefined}
      onMouseLeave={hover ? hideSoon : undefined}
      onFocus={show}
      onBlur={(e) => {
        if (!wrap.current?.contains(e.relatedTarget as Node)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <Link
        ref={trigger}
        href={detail.href}
        className="cr-link block rounded-[10px]"
        aria-describedby={popId}
        onPointerDown={(e) => {
          pointer.current = e.pointerType;
          wasOpen.current = open;
        }}
        onClick={(e) => {
          if (pointer.current === "touch" && !wasOpen.current) {
            e.preventDefault(); // first tap on a phone: show what it is; the button inside navigates
            setOpen(true);
          } else setOpen(false);
        }}
      >
        {children}
      </Link>
      <div id={popId} hidden={!open} className={inline ? "px-4 pb-4" : `absolute z-30 w-[320px] max-w-[calc(100vw-2rem)] ${pos}`}>
        <NodePopover title={title} d={detail} onGo={() => setOpen(false)} />
      </div>
    </div>
  );
}

function NodePopover({ title, d, onGo }: { title: string; d: NodeDetail; onGo: () => void }) {
  return (
    <div className="cr-pop rounded-[10px] border-2 border-edge bg-raised p-3.5 text-left text-[14px] leading-5 text-fg" style={{ boxShadow: "4px 4px 0 var(--shadow-ink)" }}>
      <div className="font-display text-[15px] font-bold">{title}</div>
      <p className="mt-1 text-fg-2">{d.does}</p>
      <div className="mt-3 border-t-[1.5px] border-line pt-2.5">
        <div className="label mb-1">Last run</div>
        {!d.lookedAt && !d.found.length && !d.added ? (
          <p className="text-fg-2">{NO_RUNS}</p>
        ) : (
          <dl className="space-y-1.5">
            {d.lookedAt && (
              <div>
                <dt className="inline font-semibold">Looked at:</dt> <dd className="inline">{d.lookedAt.replace(/^Looked at /, "")}</dd>
              </div>
            )}
            <div>
              <dt className="inline font-semibold">Found:</dt>{" "}
              <dd className="inline">
                {d.found.length ? (
                  <ul className="mt-0.5 list-disc space-y-0.5 pl-5">
                    {d.found.slice(0, 4).map((f) => (
                      <li key={f}>{f}</li>
                    ))}
                    {d.found.length > 4 && <li className="list-none text-fg-2">…and {d.found.length - 4} more</li>}
                  </ul>
                ) : (
                  "Nothing new since the last time"
                )}
              </dd>
            </div>
            {d.added && (
              <div>
                <dt className="inline font-semibold">Added:</dt> <dd className="inline">{d.added.replace(/^Added /, "")}</dd>
              </div>
            )}
          </dl>
        )}
      </div>
      <p className="mt-2.5 border-t-[1.5px] border-line pt-2.5">
        <b className="font-semibold">AI or rules:</b> {d.mode}
        {d.aiCalls !== null && (
          <span className="cr-mono text-fg-2">
            {" "}
            · {d.aiCalls} AI call{d.aiCalls === 1 ? "" : "s"}
            {d.aiNote ? ` (${d.aiNote})` : ""}
          </span>
        )}
      </p>
      <Link href={d.href} className="btn-primary btn-sm mt-3 w-fit" onClick={onGo}>
        {d.cta} <ArrowRight className="h-4 w-4" aria-hidden />
      </Link>
    </div>
  );
}

function CorePanel({ room, state, label, now, onRun, running, err, loadingCalls = false, skeleton = false }: { room: Room; state: CoreState; label: string; now: number; onRun: () => void; running: boolean; err: string | null; loadingCalls?: boolean; /** Server-rendered loading state: both layouts, switched by CSS (no JS media query before hydration), static core. */ skeleton?: boolean }) {
  const isWide = useMedia("(min-width: 1024px)");
  const showWide = skeleton || isWide;
  const showNarrow = skeleton || !isWide;
  const wide = showWide; // stage effects below key off this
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
    <section className="cr-panel rounded-[14px] border-2 border-edge" style={{ boxShadow: "6px 6px 0 var(--shadow-ink)" }} aria-label="AI core and agents">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[var(--cr-line)] px-4 py-3">
        <span className="cr-label">Pravah / AI core</span>
        <span className="cr-label inline-flex items-center gap-1.5" role="status" aria-live="polite">
          <span className={`inline-block h-2 w-2 rounded-full ${state === "attention" ? "bg-[var(--cr-red)]" : state === "working" ? "bg-[var(--cr-fg)]" : "bg-[var(--cr-fg-3)]"}`} aria-hidden />
          <span className="sr-only">AI status: </span>
          {label}
        </span>
        <span className="cr-label ml-auto hidden sm:inline">{skeleton ? "Loading…" : last ? `Last run ${last}` : "No runs yet"}</span>
        <button type="button" className="btn-primary btn-sm" onClick={onRun} disabled={running || skeleton}>
          {running ? <Loader2 className="spin h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
          {running ? "Working…" : "Run agents now"}
        </button>
      </div>
      {err && (
        <p className="px-4 pt-3 text-[14px] font-semibold text-[var(--cr-red)]" role="alert">
          {err}
        </p>
      )}

      {showWide && (
        <div className={`relative h-[560px] ${skeleton ? "hidden lg:block" : ""}`} ref={stage}>
          <DotGrid />
          <Connectors agents={room.agents} width={stageW} />
          <Inspectable id="core" title="Coordinator — the AI core" detail={room.core.detail} className="!absolute z-10 -translate-x-1/2 -translate-y-1/2 focus-within:z-20 hover:z-20" style={{ left: `${CORE.x}%`, top: `${CORE.y}%` }} place="right-center">
            <span className="cr-core flex flex-col items-center">
              <ControlCore state={state} label={label} size={CORE_SIZE} forceStatic={skeleton} />
              <span className="mt-1 block text-center">
                <span className="cr-label block">00 · Coordinator</span>
                <span className={`cr-num block text-[15px] ${state === "attention" ? "text-[var(--cr-red)]" : ""}`}>{label}</span>
              </span>
            </span>
          </Inspectable>
          <ul aria-label="Agents">
            {room.agents.map((a, i) => (
              <li key={a.key} className="absolute z-10 w-[232px] -translate-x-1/2 -translate-y-1/2 focus-within:z-20 hover:z-20" style={{ left: `${NODE_POS[a.key].x}%`, top: `${NODE_POS[a.key].y}%` }}>
                <Inspectable id={a.key} title={`${a.label} agent`} detail={a.detail} place={NODE_PLACE[a.key]}>
                  <Node n={a} i={i} now={now} hasRun={!!room.run} loadingCalls={loadingCalls} />
                </Inspectable>
              </li>
            ))}
          </ul>
        </div>
      )}
      {showNarrow && (
        <div className={skeleton ? "lg:hidden" : ""}>
          <Inspectable id={skeleton ? "core-n" : "core"} title="Coordinator — the AI core" detail={room.core.detail} inline>
            <span className="cr-node-flat flex items-center gap-4 px-4 py-4">
              <ControlCore state={state} label={label} size={104} forceStatic={skeleton} />
              <span className="block min-w-0">
                <span className="cr-label block">00 · Coordinator</span>
                <span className={`cr-num block text-[17px] ${state === "attention" ? "text-[var(--cr-red)]" : ""}`}>{label}</span>
                <span className="cr-label mt-1 block normal-case tracking-normal">{last ? `Last run ${last}` : NO_RUNS}</span>
              </span>
            </span>
          </Inspectable>
          <ul aria-label="Agents" className="border-t border-[var(--cr-line)] [&>li:last-child_.cr-node-flat]:rounded-b-[12px]">
            {room.agents.map((a, i) => (
              <li key={a.key} className="border-b border-[var(--cr-line)] last:border-b-0">
                <Inspectable id={skeleton ? `${a.key}-n` : a.key} title={`${a.label} agent`} detail={a.detail} inline>
                  <Node n={a} i={i} now={now} hasRun={!!room.run} loadingCalls={loadingCalls} flat />
                </Inspectable>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function Node({ n, i, now, hasRun, loadingCalls = false, flat = false }: { n: AgentNode; i: number; now: number; hasRun: boolean; loadingCalls?: boolean; flat?: boolean }) {
  // Helpdesk's number comes from the AI log: "Loading…" until it arrives.
  const value = loadingCalls && n.key === "triage" && n.lastAt === null ? "Loading…" : (n.value ?? (hasRun ? "Nothing to report yet" : NO_RUNS));
  return (
    <span className={`block ${flat ? "cr-node-flat px-4 py-3" : "cr-node rounded-[10px] px-3 py-2.5"}`}>
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className="cr-label">{String(i + 1).padStart(2, "0")}</span>
        <span className="font-display text-[15px] font-bold">{n.label}</span>
        <span className={`cr-label ${flat ? "ml-auto" : "w-full"} ${n.status === "fallback" ? "text-[var(--cr-fg)]" : ""}`}>{STATUS_TEXT(n, now)}</span>
      </span>
      <span className={`cr-num mt-1 block text-[15px] leading-5 ${n.alert ? "text-[var(--cr-red)]" : ""}`}>{value}</span>
      <span className="mt-0.5 block text-[12px] leading-4 text-[var(--cr-fg-3)]">{n.role}</span>
    </span>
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
    <svg className="pointer-events-none absolute inset-0 h-full w-full rounded-b-[12px]" aria-hidden>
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

function CallsToday({ room, loading = false }: { room: Room; loading?: boolean }) {
  const c = room.calls;
  const total24 = c.spark.reduce((s, n) => s + n, 0);
  const v = (x: string) => (loading ? "…" : x);
  return (
    <Section title="AI calls today" subtitle={`From the AI log (ai_calls) · ${c.day} UTC`} icon={Sparkles}>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Readout label="Calls" value={v(String(c.count))} sub={loading ? "Loading the AI log…" : `+ ${c.cacheHits} cache hits`} />
        <Readout label="Median" value={v(msText(c.p50))} sub="latency" />
        <Readout label="Fallbacks" value={v(String(c.fallbacks))} sub="rules answered" />
        <Readout label="Rejected" value={v(String(c.rejects))} sub="failed the checks" red={!loading && c.rejects > 0} />
      </div>
      <div className="mt-4">
        <div className="label mb-1.5">Last 24 h · calls per hour</div>
        {/* Same height with or without bars, so nothing moves when the log arrives. */}
        <div className="h-[72px]">{loading ? <div className="skeleton h-12 rounded" aria-hidden /> : total24 ? <Spark values={c.spark} /> : <p className="meta">No AI calls in the last 24 hours.</p>}</div>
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

// ------------------------------------------------------------------ loading state (before any data)
const loadingDetail = (key: keyof typeof DOES): NodeDetail => ({ does: DOES[key], lookedAt: null, found: [], added: null, mode: "Loading…", aiCalls: null, aiNote: null, href: key === "core" ? "#last-run" : "#", cta: CTA[key] });

/** The Control Room panel before the data arrives: the same component and the same boxes (both layouts, chosen by
 *  CSS so it's right before hydration), a static core, and "Loading…" where the numbers go — so nothing jumps. */
export function ControlRoomSkeleton() {
  const room: Room = {
    core: { state: "idle", label: "Loading…", detail: loadingDetail("core") },
    run: null,
    waiting: { urgent: 0, canWait: 0, total: 0, byAgent: {} },
    calls: { count: 0, cacheHits: 0, p50: null, fallbacks: 0, rejects: 0, spark: [], day: "" },
    agents: NODE_META.map((m) => ({ ...m, lastAt: null, status: "loading", value: "Loading…", waiting: 0, alert: false, detail: loadingDetail(m.key) })),
  };
  return (
    <div className="space-y-6" aria-busy="true">
      <CorePanel room={room} state="idle" label="Loading…" now={0} onRun={() => {}} running={false} err={null} skeleton />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="skeleton h-72 rounded-[14px] border-2 border-line" />
        ))}
      </div>
    </div>
  );
}

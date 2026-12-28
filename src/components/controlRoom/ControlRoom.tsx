"use client";
// HR › AI Control Room: the AI core (Coordinator) with the five agents stitched to it, then the panels.
// Every number: src/lib/controlRoom.ts (agent runs, approvals, ai_calls). Nothing here invents activity —
// the core pulses only while a run is really in progress.
import { Activity, ArrowRight, ArrowUpRight, BarChart3, Cpu, Hourglass, Loader2, MessageCircleQuestion, Play, Route, Send, ShieldCheck, Sparkles, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPopoverGroup, type Clock, type PopoverGroup } from "@/lib/client/popoverGroup";
import { placePopover, type Rect } from "@/lib/popoverPlace";
import type { AiCallRow } from "@/lib/aiAudit";
import { buildControlRoom, runAgentsIn, CTA, DOES, GUARDRAILS, NODE_META, type AgentNode, type ControlRoom as Room, type CoreState, type NodeDetail, type RunMode } from "@/lib/controlRoom";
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
  const running = busy || room.run?.running === true;
  // Travelling dots on the connectors (real state only): out to each agent while the run is in progress, back once
  // that agent has reported in this run, and back from everyone for a moment after the run ends.
  const [prevRunning, setPrevRunning] = useState(running);
  const [returning, setReturning] = useState(false);
  if (prevRunning !== running) {
    setPrevRunning(running);
    if (!running) setReturning(true); // the run just ended (the snapshot may catch up a moment later)
  }
  useEffect(() => {
    if (!returning) return;
    const t = setTimeout(() => setReturning(false), 2600);
    return () => clearTimeout(t);
  }, [returning]);
  const phases = useMemo(() => {
    const out: Partial<Record<AgentNode["key"], Phase>> = {};
    const r = room.run?.run;
    if (running) {
      const who = r?.running ? runAgentsIn(r) : new Set<AgentNode["key"]>(["risk", "journey", "nudge"]);
      for (const k of who) out[k] = r?.running && r.lines.some((m) => m.from_agent === k) ? "back" : "out";
    } else if (r && returning) for (const k of runAgentsIn(r)) out[k] = "back";
    return out;
  }, [running, returning, room.run]);
  return (
    <div className="space-y-6">
      <CorePanel room={room} state={state} label={label} now={now} onRun={() => run("manual")} running={running} err={err} phases={phases} loadingCalls={loadingCalls} />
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
// Wide stage (≥1024 px): the core in the middle, Risk / Follow-up at the top corners, Journey · Helpdesk · Analyst
// along the bottom. The side columns keep an empty band between their two cards, where their popovers open.
const STAGE_H = 720;
const CORE_SIZE = 280;
const CORE_Y = 290; // px, centre of the core
const NODE_POS: Record<AgentNode["key"], { x: number; y: number }> = {
  risk: { x: 15, y: 100 },
  journey: { x: 15, y: 620 },
  nudge: { x: 85, y: 100 },
  insight: { x: 85, y: 620 },
  triage: { x: 50, y: 620 },
};
const ICON: Record<AgentNode["key"], LucideIcon> = { risk: Activity, journey: Route, nudge: Send, insight: BarChart3, triage: MessageCircleQuestion };

const STATUS_TEXT = (n: AgentNode, now: number) =>
  n.status === "loading" ? "Loading…" : n.status === "idle" ? "Idle · never ran" : n.status === "on_demand" ? "On demand" : `${n.status === "fallback" ? "Fell back to rules" : "Ran"} · ${ago(n.lastAt!, now)}`;

export type Phase = "out" | "back";

// ------------------------------------------------------------------ one popover at a time
const realClock: Clock = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };
const GroupCtx = createContext<{ group: PopoverGroup; open: string | null } | null>(null);

function usePopoverGroup() {
  const [group] = useState(() => createPopoverGroup(realClock));
  const open = useSyncExternalStore(
    (cb) => group.subscribe(cb),
    () => group.open,
    () => null,
  );
  // Tap/click outside every node closes; Esc closes whatever is open (also one opened by hover).
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest?.("[data-cr-insp]")) group.close();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && group.close();
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open, group]);
  return { group, open };
}

const rectOf = (el: Element): Rect => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};

/**
 * A node (or the core) that is a real link to where it leads, with a popover about its last run.
 * Desktop: hover (after a short delay) or keyboard focus opens it; click/Enter follows the link. Phone: the first tap
 * opens it; its "Open …" button navigates; tapping another switches; tapping outside closes. Esc closes. Only one is
 * open at a time (popoverGroup.ts). On the wide stage the popover is placed toward empty space, never over another
 * card, the core or its label (popoverPlace.ts). The popover stays in the DOM (hidden when closed) and describes the
 * link, so screen readers hear it.
 */
function Inspectable({ id, title, detail, inline = false, children, className = "", style }: { id: string; title: string; detail: NodeDetail; inline?: boolean; children: React.ReactNode; className?: string; style?: React.CSSProperties }) {
  const ctx = useContext(GroupCtx)!;
  const open = ctx.open === id;
  const hover = useMedia("(hover: hover) and (pointer: fine)");
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLAnchorElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const pointer = useRef<string>("mouse");
  const wasOpen = useRef(false); // open state when the finger went down (focus opens it before the click arrives)
  const quietFocus = useRef(false); // Esc puts focus back on the link without reopening
  const popId = `cr-pop-${id}`;
  const key = id.replace(/-n$/, "");

  // Place the popover (wide stage only): measure it, then pick the first free spot.
  useLayoutEffect(() => {
    const el = pop.current;
    const w = wrap.current;
    if (!el || !w || inline) return;
    el.style.visibility = "hidden";
    if (!open) return;
    const stage = w.closest("[data-cr-stage]");
    const label = stage?.querySelector("[data-cr-label]");
    const blob = stage?.querySelector("[data-cr-blob]");
    if (!stage || !label || !blob) return;
    const cards = [...stage.querySelectorAll("[data-cr-card]")].filter((c) => !w.contains(c)).map(rectOf);
    const avoid = key === "core" ? cards : [...cards, rectOf(label), rectOf(blob)];
    const anchor = key === "core" ? rectOf(label) : rectOf(trigger.current!);
    const s = rectOf(stage);
    const { rect } = placePopover(key, anchor, { w: el.offsetWidth, h: el.offsetHeight }, avoid, { x: s.x + 8, w: s.w - 16 });
    const wr = rectOf(w);
    el.style.left = `${rect.x - wr.x}px`;
    el.style.top = `${rect.y - wr.y}px`;
    el.style.visibility = "visible";
  }, [open, inline, key]);

  return (
    <div
      ref={wrap}
      data-cr-insp
      data-open={open || undefined}
      className={`relative ${className}`}
      style={style}
      onMouseEnter={hover ? () => ctx.group.hoverEnter(id) : undefined}
      onMouseLeave={hover ? () => ctx.group.hoverLeave(id) : undefined}
      onFocus={() => {
        if (quietFocus.current) quietFocus.current = false;
        else ctx.group.focus(id);
      }}
      onBlur={(e) => {
        if (!wrap.current?.contains(e.relatedTarget as Node)) ctx.group.blur(id);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          ctx.group.close();
          if (document.activeElement !== trigger.current) quietFocus.current = true;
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
            ctx.group.tap(id);
          } else ctx.group.close();
        }}
      >
        {children}
      </Link>
      <div ref={pop} id={popId} hidden={!open} className={inline ? "px-4 pb-4" : "absolute top-0 left-0 z-40 w-[300px] max-w-[calc(100vw-2rem)]"} style={inline ? undefined : { visibility: "hidden" }}>
        <NodePopover title={title} d={detail} onGo={() => ctx.group.close()} />
      </div>
    </div>
  );
}

function NodePopover({ title, d, onGo }: { title: string; d: NodeDetail; onGo: () => void }) {
  const nothing = !d.lookedAt && !d.found.length && !d.added;
  return (
    <div className="cr-pop rounded-[10px] border-2 border-edge bg-raised p-3 text-left text-[13px] leading-[18px] text-fg" style={{ boxShadow: "4px 4px 0 var(--shadow-ink)" }}>
      <div className="font-display text-[14px] font-bold">{title}</div>
      <p className="mt-1 text-fg-2">{d.does}</p>
      <div className="mt-2 border-t-[1.5px] border-line pt-2">
        <div className="label mb-1">Last run</div>
        {nothing ? (
          <p className="text-fg-2">{NO_RUNS}</p>
        ) : (
          <dl className="space-y-1">
            {d.lookedAt && (
              <div>
                <dt className="inline font-semibold">Looked at:</dt> <dd className="inline">{d.lookedAt.replace(/^Looked at /, "")}</dd>
              </div>
            )}
            <div>
              <dt className="inline font-semibold">Found:</dt>{" "}
              <dd className="inline">
                {d.found.length ? (
                  <>
                    <span className="line-clamp-2 inline">{d.found[0]}</span>
                    {d.found.length > 1 && <span className="text-fg-2"> (+{d.found.length - 1} more)</span>}
                  </>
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
      <p className="mt-2 border-t-[1.5px] border-line pt-2">
        <b className="font-semibold">AI or rules:</b> {d.mode}
        {d.aiCalls !== null && (
          <span className="cr-mono text-fg-2">
            {" "}
            · {d.aiCalls} AI call{d.aiCalls === 1 ? "" : "s"}
            {d.aiNote ? ` (${d.aiNote})` : ""}
          </span>
        )}
      </p>
      <Link href={d.href} className="btn-primary btn-sm mt-2.5 w-fit" onClick={onGo}>
        {d.cta} <ArrowRight className="h-4 w-4" aria-hidden />
      </Link>
    </div>
  );
}

type Geo = { w: number; cards: Partial<Record<AgentNode["key"], Rect>>; label: Rect | null };

function CorePanel({ room, state, label, now, onRun, running, err, phases = {}, loadingCalls = false, skeleton = false }: { room: Room; state: CoreState; label: string; now: number; onRun: () => void; running: boolean; err: string | null; phases?: Partial<Record<AgentNode["key"], Phase>>; loadingCalls?: boolean; /** Server-rendered loading state: both layouts, switched by CSS (no JS media query before hydration), static core. */ skeleton?: boolean }) {
  const isWide = useMedia("(min-width: 1024px)");
  const showWide = skeleton || isWide;
  const showNarrow = skeleton || !isWide;
  const { group, open } = usePopoverGroup();
  const stage = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<Geo | null>(null);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => {
      const s = el.getBoundingClientRect();
      const rel = (x: Element | null): Rect | null => {
        if (!x) return null;
        const r = x.getBoundingClientRect();
        return { x: r.left - s.left, y: r.top - s.top, w: r.width, h: r.height };
      };
      const cards: Geo["cards"] = {};
      for (const c of el.querySelectorAll<HTMLElement>("[data-cr-card]")) cards[c.dataset.crCard as AgentNode["key"]] = rel(c)!;
      setGeo({ w: s.width, cards, label: rel(el.querySelector("[data-cr-label]")) });
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const c of el.querySelectorAll("[data-cr-card], [data-cr-label]")) ro.observe(c);
    return () => ro.disconnect();
  }, [showWide]);
  const last = room.run ? ago(room.run.at, now) : null;
  const dim = (x: string) => (loadingCalls || skeleton ? "…" : x);
  return (
    <GroupCtx.Provider value={{ group, open }}>
      <section className="cr-panel rounded-[14px] border-2 border-edge" style={{ boxShadow: "6px 6px 0 var(--shadow-ink)" }} aria-label="AI core and agents">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[var(--cr-line)] px-4 py-3">
          <span className="cr-label">Pravah / AI core</span>
          <span className="cr-label inline-flex items-center gap-1.5" role="status" aria-live="polite">
            <span className={`inline-block h-2 w-2 rounded-full ${state === "attention" ? "bg-[var(--cr-red)]" : state === "working" ? "bg-[var(--cr-fg)]" : "bg-[var(--cr-fg-3)]"}`} aria-hidden />
            <span className="sr-only">AI status: </span>
            {label}
          </span>
          <span className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="cr-label">
              AI calls today <b className="cr-num text-[12px] text-[var(--cr-fg)]">{dim(String(room.calls.count))}</b>
            </span>
            <span className="cr-label">
              Median <b className="cr-num text-[12px] text-[var(--cr-fg)] normal-case">{dim(msText(room.calls.p50))}</b>
            </span>
            <span className="cr-label hidden sm:inline">{skeleton ? "Loading…" : last ? `Last run ${last}` : "No runs yet"}</span>
          </span>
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
          <div className={`relative ${skeleton ? "hidden lg:block" : ""}`} style={{ height: STAGE_H }} ref={stage} data-cr-stage>
            <DotGrid />
            {geo && <Connectors agents={room.agents} geo={geo} phases={phases} ports="lines" />}
            <Inspectable
              id="core"
              title="Coordinator — the AI core"
              detail={room.core.detail}
              className={`!absolute -translate-x-1/2 -translate-y-1/2 ${open === "core" ? "z-30" : "z-10"}`}
              style={{ left: "50%", top: CORE_Y }}
            >
              <span className="cr-core block" data-cr-blob>
                <ControlCore state={state} label={label} size={CORE_SIZE} forceStatic={skeleton} />
              </span>
            </Inspectable>
            {/* The label sits under the core (outside its square), so the Helpdesk line can start below it. */}
            <span data-cr-label className="pointer-events-none absolute -translate-x-1/2 text-center" style={{ left: "50%", top: CORE_Y + CORE_SIZE / 2 + 4 }}>
              <span className="cr-label block">00 · Coordinator</span>
              <span className={`cr-num block text-[15px] whitespace-nowrap ${state === "attention" ? "text-[var(--cr-red)]" : ""}`}>{label}</span>
            </span>
            <ul aria-label="Agents">
              {room.agents.map((a) => (
                <li key={a.key} className={`absolute w-[236px] -translate-x-1/2 -translate-y-1/2 ${open === a.key ? "z-30" : "z-10"}`} style={{ left: `${NODE_POS[a.key].x}%`, top: NODE_POS[a.key].y }}>
                  <Inspectable id={a.key} title={`${a.label} agent`} detail={a.detail}>
                    <Node n={a} now={now} hasRun={!!room.run} loadingCalls={loadingCalls} />
                  </Inspectable>
                </li>
              ))}
            </ul>
            {geo && <Connectors agents={room.agents} geo={geo} phases={phases} ports="ports" />}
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
              {room.agents.map((a) => (
                <li key={a.key} className="border-b border-[var(--cr-line)] last:border-b-0">
                  <Inspectable id={skeleton ? `${a.key}-n` : a.key} title={`${a.label} agent`} detail={a.detail} inline>
                    <Node n={a} now={now} hasRun={!!room.run} loadingCalls={loadingCalls} flat />
                  </Inspectable>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </GroupCtx.Provider>
  );
}

/** An agent card, Nothing-style: icon · name · status LED; the hero number with its label; a one-line breakdown;
 *  the last-run footer. Every number is the node's real value (controlRoom.ts); the full sentence is read out too. */
function Node({ n, now, hasRun, loadingCalls = false, flat = false }: { n: AgentNode; now: number; hasRun: boolean; loadingCalls?: boolean; flat?: boolean }) {
  const Icon = ICON[n.key];
  // Helpdesk's number comes from the AI log: "Loading…" until it arrives (in its final place).
  const loading = n.status === "loading" || (loadingCalls && n.key === "triage");
  const led = loading ? "off" : n.alert ? "red" : n.status === "ran" || n.status === "fallback" ? "ok" : "off";
  const ledText = { off: n.status === "on_demand" ? "on demand" : "not run", ok: "ran", red: "has urgent items" }[led];
  const hero = loading || n.hero === null ? "--" : String(n.hero).padStart(2, "0");
  const unit = loading ? "Loading…" : n.hero === null ? (hasRun ? "Nothing to report yet" : "No runs yet") : n.unit;
  const spoken = loading ? "Loading" : (n.value ?? (hasRun ? "Nothing to report yet" : NO_RUNS));
  const heroRed = n.key === "risk" && n.alert;
  const top = (
    <span className="flex items-center gap-2">
      <Icon className="h-4 w-4 shrink-0 text-[var(--cr-fg-3)]" aria-hidden strokeWidth={2.2} />
      <span className="font-display text-[15px] leading-5 font-bold">{n.label}</span>
      <span className={`cr-led ${flat ? "" : "ml-auto"}`} data-led={led} title={ledText} aria-hidden />
    </span>
  );
  const status = <span className={`cr-label block truncate text-[10px] leading-[14px] ${n.status === "fallback" ? "text-[var(--cr-fg)]" : ""}`}>{STATUS_TEXT(n, now)}</span>;
  const breakdown = <span className="block truncate text-[12px] leading-4 text-[var(--cr-fg-3)]">{loading ? "\u00a0" : (n.breakdown ?? "\u00a0")}</span>;
  if (flat)
    return (
      <span className="cr-node-flat flex items-center gap-3 px-4 py-3">
        <span className="block min-w-0 flex-1">
          {top}
          <span className="cr-label mt-1 block truncate normal-case tracking-normal" aria-hidden>
            {unit}
          </span>
          {breakdown}
          <span className="mt-1 block">{status}</span>
        </span>
        <span className={`cr-num cr-hero shrink-0 text-[34px] leading-[38px] ${heroRed ? "text-[var(--cr-red)]" : ""}`} aria-hidden>
          {hero}
        </span>
        <span className="sr-only">{spoken}</span>
      </span>
    );
  return (
    <span className="cr-node block rounded-[10px] px-3 pt-2.5 pb-2" data-cr-card={n.key}>
      {top}
      <span className={`cr-num cr-hero mt-1.5 block text-[40px] leading-[44px] ${heroRed ? "text-[var(--cr-red)]" : ""}`} aria-hidden>
        {hero}
      </span>
      <span className="cr-label block truncate normal-case tracking-normal" aria-hidden>
        {unit}
      </span>
      <span className="sr-only">{spoken}</span>
      {breakdown}
      <span className="mt-1.5 block border-t border-[var(--cr-line)] pt-1.5">{status}</span>
    </span>
  );
}

/**
 * Lines from the core to each card, with round ports where they meet; drawn twice — the lines under the cards, the
 * ports (and travelling dots) over them. While a run is in progress, dots travel core → agent; once the agent has
 * reported (or the run ends), they travel back. Idle: still lines. Reduced motion: no travelling dots.
 */
function Connectors({ agents, geo, phases, ports }: { agents: AgentNode[]; geo: Geo; phases: Partial<Record<AgentNode["key"], Phase>>; ports: "lines" | "ports" }) {
  const reduced = useMedia("(prefers-reduced-motion: reduce)", true);
  const cx = geo.w / 2;
  const cy = CORE_Y;
  const r = CORE_SIZE * 0.47; // just outside the urgent ring
  const segs = agents.flatMap((a) => {
    const c = geo.cards[a.key];
    if (!c) return [];
    if (a.key === "triage") {
      // Straight down from under the core's label, so the line never crosses it.
      const y1 = geo.label ? geo.label.y + geo.label.h + 8 : cy + r;
      return [{ a, x1: cx, y1, x2: cx, y2: c.y }];
    }
    const px = c.x + c.w / 2;
    const py = c.y + c.h / 2;
    const dx = cx - px;
    const dy = cy - py;
    const d = Math.hypot(dx, dy) || 1;
    const t = Math.min(dx ? c.w / 2 / Math.abs(dx) : Infinity, dy ? c.h / 2 / Math.abs(dy) : Infinity);
    return [{ a, x1: cx - (dx / d) * r, y1: cy - (dy / d) * r, x2: px + dx * t, y2: py + dy * t }];
  });
  const colour = (a: AgentNode) => (a.alert ? "var(--cr-red)" : "var(--cr-line-2)");
  return (
    <svg className={`pointer-events-none absolute inset-0 h-full w-full ${ports === "ports" ? "z-20" : ""}`} viewBox={`0 0 ${geo.w} ${STAGE_H}`} aria-hidden data-cr-connectors={ports}>
      {segs.map(({ a, x1, y1, x2, y2 }) =>
        ports === "lines" ? (
          <line key={a.key} x1={x1} y1={y1} x2={x2} y2={y2} stroke={colour(a)} strokeWidth={a.alert ? 1.5 : 1} strokeDasharray={a.status === "idle" ? "3 4" : undefined} />
        ) : (
          <g key={a.key}>
            <circle cx={x1} cy={y1} r={4} style={{ fill: "var(--cr-port)" }} stroke={colour(a)} strokeWidth={1.5} />
            <circle cx={x2} cy={y2} r={4} style={{ fill: "var(--cr-port)" }} stroke={colour(a)} strokeWidth={1.5} />
            {!reduced &&
              phases[a.key] &&
              [0, 1, 2].map((k) => {
                const back = phases[a.key] === "back";
                const path = back ? `M${x2},${y2} L${x1},${y1}` : `M${x1},${y1} L${x2},${y2}`;
                return (
                  <circle key={`${phases[a.key]}-${k}`} className="cr-travel" r={2.6} style={{ fill: a.alert ? "var(--cr-red)" : "var(--cr-led-ok)" }}>
                    <animateMotion dur="1.5s" begin={`${-k * 0.5}s`} repeatCount="indefinite" path={path} />
                  </circle>
                );
              })}
          </g>
        ),
      )}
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
    agents: NODE_META.map((m) => ({ ...m, lastAt: null, status: "loading", value: "Loading…", waiting: 0, urgent: 0, alert: false, hero: null, unit: "", breakdown: null, detail: loadingDetail(m.key) })),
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

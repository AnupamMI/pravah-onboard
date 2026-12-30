"use client";
// HR › AI Control Room: the AI core (Coordinator) with the AI team inside it — click the core to open the team.
// Every number: src/lib/controlRoom.ts (agent runs, approvals, ai_calls). Nothing here invents activity —
// the core pulses only while a run is really in progress.
import { Activity, ArrowRight, ArrowUpRight, BarChart3, Cpu, Hourglass, MessageCircleQuestion, Play, Route, Send, ShieldCheck, Sparkles, X, type LucideIcon } from "lucide-react";
import { animate } from "motion";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPopoverGroup, type Clock, type PopoverGroup } from "@/lib/client/popoverGroup";
import { cardLook, cardPhase, corePhase, countUp, dropletAt, initialTeamOpen, OPEN_MS, CORE_PX, STAGE_H, STRIP_H, TEAM_ORDER, TEAM_STORAGE_KEY, teamLayout, type TeamKey } from "@/lib/teamLayout";
import type { AiCallRow } from "@/lib/aiAudit";
import { tracingStatusText, type TracingStatus } from "@/lib/langfuseTrace";
import { useData } from "@/lib/client/data";
import { buildControlRoom, runAgentsIn, CTA, DOES, GUARDRAILS, NODE_META, type AgentNode, type ControlRoom as Room, type CoreState, type NodeDetail, type RunMode, type TeamCard } from "@/lib/controlRoom";
import type { Employee, Snapshot } from "@/lib/types";
import { ago, PlainSteps, useRunAgents } from "../Agents";
import { ProgressButton } from "../Motion";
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
/** tracing: the last Langfuse export's result, from the server (null while the AI log loads). onTraced: read it again. */
export function ControlRoom({ snap, me, calls, tracing = null, onTraced }: { snap: Snapshot; me: Employee; calls: AiCallRow[] | null; tracing?: TracingStatus | null; onTraced?: () => void }) {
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
        <CallsToday room={room} loading={loadingCalls} tracing={tracing} me={me} onTraced={onTraced} />
        <Guardrails />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ the core panel: the AI team lives inside the core
// Closed (default): only the core, with one readout under it. Click / Enter / Space on the core opens the team: the
// core ripples, six droplets leave it on curves, their lines draw behind them, each droplet grows into its card and
// the numbers count up; the core settles smaller. Clicking it again, "Close" or Esc plays it backwards. One timeline
// (Motion drives a single progress value; teamLayout.ts says where everything is at each moment). Hover / focus on a
// card explains it in the detail strip at the bottom of the panel — no floating popovers.
const ICON: Record<TeamKey, LucideIcon> = { core: Cpu, risk: Activity, journey: Route, nudge: Send, insight: BarChart3, triage: MessageCircleQuestion };
const NARROW_H = 700; // phone: the same height closed and open, so opening never moves the page below
const TITLE = (c: TeamCard) => (c.key === "core" ? "Coordinator — the AI core" : `${c.label} agent`);

const STATUS_TEXT = (n: TeamCard, now: number) =>
  n.status === "loading" ? "Loading…" : n.status === "idle" ? "Idle · never ran" : n.status === "on_demand" ? "On demand" : `${n.status === "fallback" ? "Fell back to rules" : "Ran"} · ${ago(n.lastAt!, now)}`;

export type Phase = "out" | "back";

// One card highlighted at a time (the same controller as before: hover after 150 ms, 200 ms grace to move on).
const realClock: Clock = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };
function useActiveCard(open: boolean) {
  const [group] = useState(() => createPopoverGroup(realClock));
  const active = useSyncExternalStore(
    (cb) => group.subscribe(cb),
    () => group.open,
    () => null,
  ) as TeamKey | null;
  // Phone: tapping outside the cards and the strip clears the highlight.
  useEffect(() => {
    if (!active) return;
    const away = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest?.("[data-cr-insp]")) group.close();
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [active, group]);
  useEffect(() => {
    if (!open) group.close();
  }, [open, group]);
  return { group, active: open ? active : null };
}

const readInitialOpen = () => (typeof window === "undefined" ? false : initialTeamOpen(window.location.search, () => window.sessionStorage.getItem(TEAM_STORAGE_KEY)));

/** Open / closed, remembered for the session; `p` is the timeline position in ms (0 = closed, OPEN_MS = open). */
function useTeam(reduced: boolean, skeleton: boolean) {
  const [open, setOpen] = useState(() => !skeleton && readInitialOpen());
  const [p, setP] = useState(() => (open ? OPEN_MS : 0));
  const pRef = useRef(p);
  const [ripple, setRipple] = useState(0);
  const anim = useRef<{ stop: () => void } | null>(null);
  useEffect(() => () => anim.current?.stop(), []);
  const set = useCallback(
    (next: boolean) => {
      setOpen(next);
      try {
        window.sessionStorage.setItem(TEAM_STORAGE_KEY, next ? "1" : "0");
      } catch {
        /* storage blocked: still works, just not remembered */
      }
      anim.current?.stop();
      const to = next ? OPEN_MS : 0;
      if (reduced) {
        // Reduced motion: no droplets, no count-up, no ripple — the cards fade in / out in place (CSS).
        pRef.current = to;
        setP(to);
        return;
      }
      if (next) setRipple((r) => r + 1);
      anim.current = animate(pRef.current, to, {
        duration: (Math.abs(to - pRef.current) / 1000) * (next ? 1 : 0.75),
        ease: "linear",
        onUpdate: (v) => {
          pRef.current = v;
          setP(v);
        },
        onComplete: () => {
          if (!next) setRipple((r) => r + 1); // the team is back inside: one ripple
        },
      });
    },
    [reduced],
  );
  return { open, p, ripple, set };
}

function CorePanel({ room, state, label, now, onRun, running, err, phases = {}, loadingCalls = false, skeleton = false }: { room: Room; state: CoreState; label: string; now: number; onRun: () => void; running: boolean; err: string | null; phases?: Partial<Record<AgentNode["key"], Phase>>; loadingCalls?: boolean; /** Server-rendered loading state: both layouts, switched by CSS (no JS media query before hydration), static core. */ skeleton?: boolean }) {
  const isWide = useMedia("(min-width: 1024px)");
  const reduced = useMedia("(prefers-reduced-motion: reduce)", true);
  const hover = useMedia("(hover: hover) and (pointer: fine)");
  const showWide = skeleton || isWide;
  const showNarrow = skeleton || !isWide;
  const team = useTeam(reduced, skeleton);
  const { group, active } = useActiveCard(team.open);
  const stage = useRef<HTMLDivElement>(null);
  const coreBtn = useRef<HTMLButtonElement>(null);
  const [w, setW] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth)); // fires once on observe, before the first paint
    ro.observe(el);
    return () => ro.disconnect();
  }, [showWide]);
  const last = room.run ? ago(room.run.at, now) : null;
  const dim = (x: string) => (loadingCalls || skeleton ? "…" : x);
  const toggle = () => {
    // On a phone the core is a different button open and closed: keep keyboard focus on it.
    const hadFocus = (document.activeElement as Element | null)?.closest?.("[data-cr-blob], [data-cr-close]");
    team.set(!team.open);
    if (hadFocus) requestAnimationFrame(() => coreBtn.current?.focus());
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" && team.open) {
      e.stopPropagation();
      team.set(false);
      coreBtn.current?.focus();
    }
  };
  const coreHover = team.open && hover ? { onMouseEnter: () => group.hoverEnter("core"), onMouseLeave: () => group.hoverLeave("core") } : {};
  const readout = <CoreReadout room={room} last={last} skeleton={skeleton} touch={!hover} />;
  const coreLabel = team.open ? "Close the AI team" : `Open the AI team (${room.team.length} agents)`;
  return (
    <section className="cr-panel rounded-[14px] border-2 border-edge" style={{ boxShadow: "6px 6px 0 var(--shadow-ink)" }} aria-label="AI core and agents" onKeyDown={onKeyDown}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[var(--cr-line)] px-4 py-3">
        <span className="cr-label">Pravah / AI core</span>
        <span className="cr-label inline-flex items-center gap-1.5" role="status" aria-live="polite">
          <span className={`inline-block h-2 w-2 rounded-full ${state === "attention" ? "bg-[var(--cr-red)]" : state === "working" ? "bg-[var(--cr-fg)]" : "bg-[var(--cr-fg-3)]"}`} aria-hidden />
          <span className="sr-only">AI status: </span>
          {label}
        </span>
        <span className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="cr-label">
            Live AI calls today <b className="cr-num text-[12px] text-[var(--cr-fg)]">{dim(String(room.calls.count))}</b>
            {room.calls.setup > 0 && !skeleton && (
              <span title="Setup scripts (scenario:warm) — not app traffic">
                {" "}· setup <b className="cr-num text-[12px] text-[var(--cr-fg)]">{room.calls.setup}</b>
              </span>
            )}
          </span>
          <span className="cr-label">
            Median <b className="cr-num text-[12px] text-[var(--cr-fg)] normal-case">{dim(msText(room.calls.p50))}</b>
          </span>
          <span className="cr-label hidden sm:inline">{skeleton ? "Loading…" : last ? `Last run ${last}` : "No runs yet"}</span>
        </span>
        <ProgressButton className="btn-primary btn-sm" busy={running} failed={!!err} disabled={skeleton} onClick={onRun} icon={<Play className="h-4 w-4" aria-hidden />} srDone="Done — the agents have looked">
          Run agents now
        </ProgressButton>
      </div>
      {err && (
        <p className="px-4 pt-3 text-[14px] font-semibold text-[var(--cr-red)]" role="alert">
          {err}
        </p>
      )}

      {showWide && (
        <div className={`relative overflow-hidden rounded-b-[12px] ${skeleton ? "hidden lg:block" : ""}`} data-team={team.open ? "open" : "closed"}>
          <DotGrid />
          <div className="relative overflow-hidden" style={{ height: STAGE_H }} ref={stage} data-cr-stage>
            {w !== null && !skeleton && <WideTeam room={room} w={w} p={team.p} open={team.open} reduced={reduced} hover={hover} group={group} active={active} now={now} phases={phases} loadingCalls={loadingCalls} />}
            <WideCore state={state} label={label} p={team.p} w={w} reduced={reduced} skeleton={skeleton} ripple={team.ripple} open={team.open} btnLabel={coreLabel} onToggle={toggle} btnRef={coreBtn} coreHover={coreHover} onFocusOpen={() => team.open && group.focus("core")} onBlurOpen={() => group.blur("core")} readout={readout} />
          </div>
          <DetailStrip room={room} active={active} open={team.open} group={group} hover={hover} />
        </div>
      )}
      {showNarrow && (
        <div className={`flex flex-col ${skeleton ? "lg:hidden" : ""}`} style={{ minHeight: NARROW_H }} data-team={team.open ? "open" : "closed"}>
          <NarrowTeam room={room} state={state} label={label} open={team.open} skeleton={skeleton} onToggle={toggle} btnLabel={coreLabel} btnRef={isWide ? undefined : coreBtn} readout={readout} group={group} active={active} now={now} loadingCalls={loadingCalls} />
        </div>
      )}
    </section>
  );
}

/** Under the closed core: the essentials, so HR doesn't have to open anything. Red only for "N urgent waiting". */
function CoreReadout({ room, last, skeleton, touch }: { room: Room; last: string | null; skeleton: boolean; touch: boolean }) {
  if (skeleton) return <span className="cr-label block text-center">Loading…</span>;
  const u = room.waiting.urgent;
  return (
    <span className="block text-center text-[13px] leading-5 text-[var(--cr-fg-3)]">
      {room.run ? <span className={u ? "font-semibold text-[var(--cr-red)]" : ""}>{u ? `${u} urgent waiting` : "Nothing urgent"}</span> : <span>No runs yet</span>}
      {last && <span> · last run {last}</span>}
      <span className="block sm:inline">
        <span className="hidden sm:inline"> · </span>
        {touch ? "Tap" : "Click"} the core to open the AI team
      </span>
    </span>
  );
}

function WideCore({ state, label, p, w, reduced, skeleton, ripple, open, btnLabel, onToggle, btnRef, coreHover, onFocusOpen, onBlurOpen, readout }: { state: CoreState; label: string; p: number; w: number | null; reduced: boolean; skeleton: boolean; ripple: number; open: boolean; btnLabel: string; onToggle: () => void; btnRef: React.Ref<HTMLButtonElement>; coreHover: object; onFocusOpen: () => void; onBlurOpen: () => void; readout: React.ReactNode }) {
  const lay = teamLayout(w ?? 1200);
  const c = corePhase(reduced ? (open ? OPEN_MS : 0) : p, lay);
  const closedness = reduced ? (open ? 0 : 1) : Math.max(0, 1 - p / 300);
  return (
    <>
      <span className="absolute z-20" style={{ left: "50%", top: c.at.y, transform: `translate(-50%, -50%) scale(${c.scale * c.sx}, ${c.scale * c.sy})` }}>
        <button ref={btnRef} type="button" className="cr-core-btn block rounded-full" aria-expanded={open} aria-controls={skeleton ? undefined : "cr-team"} aria-label={btnLabel} onClick={onToggle} onFocus={onFocusOpen} onBlur={onBlurOpen} disabled={skeleton} data-cr-insp data-cr-blob {...coreHover}>
          <span className="cr-core-inner block">
            <ControlCore state={state} label={label} size={CORE_PX} forceStatic={skeleton} decorative ripple={ripple} calm={open} />
          </span>
        </button>
      </span>
      {/* Closed: the readout under the core. Open: a small Close button in its place. Same box, so nothing moves. */}
      <span className="absolute z-20 w-[min(560px,90%)] -translate-x-1/2" style={{ left: "50%", top: lay.core.closed.y + CORE_PX / 2 + 12, opacity: closedness, visibility: closedness > 0.01 ? "visible" : "hidden" }} data-cr-readout>
        {readout}
      </span>
      {open && (
        <span className="absolute z-20 -translate-x-1/2" style={{ left: "50%", top: lay.core.open.y + (CORE_PX * lay.core.scale) / 2 + 22 }}>
          <button type="button" className="btn btn-sm" onClick={onToggle} aria-controls="cr-team" data-cr-close>
            <X className="h-4 w-4" aria-hidden /> Close
          </button>
        </span>
      )}
    </>
  );
}

/** The six cards, their lines and ports, and the droplets — all positioned from the one timeline value `p`. */
function WideTeam({ room, w, p, open, reduced, hover, group, active, now, phases, loadingCalls }: { room: Room; w: number; p: number; open: boolean; reduced: boolean; hover: boolean; group: PopoverGroup; active: TeamKey | null; now: number; phases: Partial<Record<AgentNode["key"], Phase>>; loadingCalls: boolean }) {
  const lay = teamLayout(w);
  const t = reduced ? OPEN_MS : p; // reduced motion: everything in place, the whole team fades (CSS)
  const shown = reduced ? open : p > 0;
  const core = corePhase(t, lay);
  const settled = t >= OPEN_MS;
  return (
    <div id="cr-team" className={`absolute inset-0 ${reduced ? "cr-team-fade" : ""}`} data-shown={shown || undefined} inert={!open} aria-hidden={!shown || undefined}>
      <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${w} ${STAGE_H}`} aria-hidden data-cr-lines>
        {TEAM_ORDER.map((k, i) => {
          const ln = lay.lines[k];
          const ph = cardPhase(t, i);
          const on = active === k;
          return (
            <g key={k} data-line={k}>
              <line x1={ln.from.x} y1={ln.from.y} x2={ln.to.x} y2={ln.to.y} style={{ stroke: "var(--cr-wire-line)" }} strokeOpacity={on ? 1 : active ? 0.3 : 0.75} strokeWidth={on ? 2 : 1} strokeDasharray={ln.len} strokeDashoffset={ln.len * (1 - ph.drop)} />
              {ph.drop >= 1 && (
                <>
                  <circle cx={ln.from.x} cy={ln.from.y} r={4} style={{ fill: "var(--cr-port)", stroke: "var(--cr-wire-line)" }} strokeWidth={1.5} data-port="core" />
                  <circle cx={ln.to.x} cy={ln.to.y} r={4} style={{ fill: "var(--cr-port)", stroke: "var(--cr-wire-line)" }} strokeWidth={1.5} data-port="card" />
                </>
              )}
              {/* Dots travel core → agent while a run is really in progress, and back once it has reported. */}
              {settled &&
                !reduced &&
                k !== "core" &&
                phases[k] &&
                [0, 1, 2].map((j) => {
                  const back = phases[k] === "back";
                  const path = back ? `M${ln.to.x},${ln.to.y} L${ln.from.x},${ln.from.y}` : `M${ln.from.x},${ln.from.y} L${ln.to.x},${ln.to.y}`;
                  return (
                    <circle key={`${phases[k]}-${j}`} className="cr-travel" r={2.6} style={{ fill: "var(--cr-led-ok)" }}>
                      <animateMotion dur="1.5s" begin={`${-j * 0.5}s`} repeatCount="indefinite" path={path} />
                    </circle>
                  );
                })}
            </g>
          );
        })}
        {/* Droplets: leave the core's centre on a curve, staggered; gone once they have grown into their card. */}
        {!reduced &&
          TEAM_ORDER.map((k, i) => {
            const ph = cardPhase(t, i);
            if (ph.drop <= 0 || ph.card > 0) return null;
            const at = dropletAt(ph.drop, core.at, lay.cards[k].c);
            return <circle key={k} cx={at.x} cy={at.y} r={7} style={{ fill: "var(--cr-led-ok)" }} data-droplet={k} />;
          })}
      </svg>
      <ul aria-label="The AI team">
        {room.team.map((c) => {
          const i = TEAM_ORDER.indexOf(c.key);
          const box = lay.cards[c.key];
          const ph = cardPhase(t, i);
          const s = 0.06 + 0.94 * ph.card;
          return (
            <li key={c.key} className="absolute" style={{ left: box.x, top: box.y, width: box.w, height: box.h, transform: `scale(${s})`, opacity: ph.card > 0 ? 1 : 0, zIndex: active === c.key ? 30 : 10 }} data-look={cardLook(active, c.key)}>
              <CardLink k={c.key} href={c.detail.href} group={group} active={active} hover={hover} describedBy={`cr-detail-${c.key}`}>
                <Card n={c} now={now} hasRun={!!room.run} loadingCalls={loadingCalls} count={reduced ? 1 : ph.count} radius={ph.card} contentOpacity={Math.min(1, Math.max(0, (ph.card - 0.55) / 0.45))} />
              </CardLink>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** A card is a real link to where it leads. Hover (desktop) or focus highlights it and explains it in the strip; on a
 *  phone the first tap explains it (the strip's button navigates), tapping another switches. */
function CardLink({ k, href, group, active, hover, describedBy, children, className = "" }: { k: TeamKey; href: string; group: PopoverGroup; active: TeamKey | null; hover: boolean; describedBy: string; children: React.ReactNode; className?: string }) {
  const pointer = useRef("mouse");
  const wasOn = useRef(false);
  return (
    <Link
      href={href}
      data-cr-insp
      data-cr-card-link={k}
      className={`cr-link block h-full ${className}`}
      aria-describedby={describedBy}
      onMouseEnter={hover ? () => group.hoverEnter(k) : undefined}
      onMouseLeave={hover ? () => group.hoverLeave(k) : undefined}
      onFocus={() => group.focus(k)}
      onBlur={(e) => {
        // Moving into the explanation (its "Open …" button) keeps it.
        if (!(e.relatedTarget as Element | null)?.closest?.("[data-cr-strip]")) group.blur(k);
      }}
      onPointerDown={(e) => {
        pointer.current = e.pointerType;
        wasOn.current = active === k;
      }}
      onClick={(e) => {
        if (pointer.current === "touch" && !wasOn.current) {
          e.preventDefault(); // first tap on a phone: explain; the button in the explanation navigates
          group.tap(k);
        }
      }}
    >
      {children}
    </Link>
  );
}

/** A card, Nothing-style: icon · name · status light; the big number with its label; a one-line breakdown; the
 *  last-run line. Every number is the real value (controlRoom.ts) — the count-up only runs from 00 to it. */
function Card({ n, now, hasRun, loadingCalls = false, flat = false, count = 1, radius = 1, contentOpacity = 1 }: { n: TeamCard; now: number; hasRun: boolean; loadingCalls?: boolean; flat?: boolean; count?: number; radius?: number; contentOpacity?: number }) {
  const Icon = ICON[n.key];
  // Helpdesk's number comes from the AI log: "Loading…" until it arrives (in its final place).
  const loading = n.status === "loading" || (loadingCalls && n.key === "triage");
  const led = loading ? "off" : n.alert ? "red" : n.status === "ran" || n.status === "fallback" ? "ok" : "off";
  const ledText = { off: n.status === "on_demand" ? "on demand" : "not run", ok: "ran", red: "has urgent items" }[led];
  const hero = loading || n.hero === null ? "--" : String(countUp(n.hero, count)).padStart(2, "0");
  const unit = loading ? "Loading…" : n.hero === null ? (hasRun ? "Nothing to report yet" : "No runs yet") : n.unit;
  const spoken = loading ? "Loading" : (n.value ?? (hasRun ? "Nothing to report yet" : NO_RUNS));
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
        <span className="cr-num cr-hero shrink-0 text-[34px] leading-[38px]" aria-hidden>
          {hero}
        </span>
        <span className="sr-only">{spoken}</span>
      </span>
    );
  return (
    <span className="cr-node block h-full overflow-hidden px-3 pt-2.5 pb-2" style={{ borderRadius: radius >= 1 ? 10 : `calc(${(1 - radius) * 50}% + ${radius * 10}px)` }} data-cr-card={n.key}>
      <span className="block" style={contentOpacity < 1 ? { opacity: contentOpacity } : undefined}>
        {top}
        <span className="cr-num cr-hero mt-1.5 block text-[40px] leading-[44px]" aria-hidden>
          {hero}
        </span>
        <span className="cr-label block truncate normal-case tracking-normal" aria-hidden>
          {unit}
        </span>
        <span className="sr-only">{spoken}</span>
        {breakdown}
        <span className="mt-1.5 block border-t border-[var(--cr-line)] pt-1.5">{status}</span>
      </span>
    </span>
  );
}

/** The explanation of the highlighted card, in a fixed strip at the bottom of the panel (desktop). Every card's
 *  explanation is in the page (hidden unless highlighted) and describes its link, so screen readers hear it. */
function DetailStrip({ room, active, open, group, hover }: { room: Room; active: TeamKey | null; open: boolean; group: PopoverGroup; hover: boolean }) {
  const bridge = hover && active ? { onMouseEnter: () => group.hoverEnter(active), onMouseLeave: () => group.hoverLeave(active) } : {};
  return (
    <div className={`relative border-t px-5 py-4 ${open ? "border-[var(--cr-line)] bg-[var(--cr-bg)]" : "border-transparent"}`} style={{ height: STRIP_H }} data-cr-strip data-cr-insp {...bridge}>
      {room.team.map((c) => (
        <div key={c.key} id={`cr-detail-${c.key}`} hidden={active !== c.key} data-detail={c.key}>
          <Detail title={TITLE(c)} d={c.detail} wide onGo={() => group.close()} />
        </div>
      ))}
      {!active && (
        <p className="cr-label flex h-full items-center justify-center text-center" data-cr-hint>
          {open ? (hover ? "Hover an agent to see what it did" : "Tap an agent to see what it did") : "\u00a0"}
        </p>
      )}
    </div>
  );
}

function Detail({ title, d, wide = false, onGo }: { title: string; d: NodeDetail; wide?: boolean; onGo: () => void }) {
  const nothing = !d.lookedAt && !d.found.length && !d.added;
  return (
    <div className={`text-left text-[13px] leading-[18px] text-fg ${wide ? "grid h-full grid-cols-[1.1fr_1.7fr_1fr] gap-6" : "space-y-2"}`}>
      <div className="min-w-0">
        <div className="font-display text-[14px] font-bold">{title}</div>
        <p className="mt-1 line-clamp-3 text-fg-2">{d.does}</p>
      </div>
      <div className={`min-w-0 ${wide ? "" : "border-t-[1.5px] border-line pt-2"}`}>
        <div className="label mb-1">Last run</div>
        {nothing ? (
          <p className="text-fg-2">{NO_RUNS}</p>
        ) : (
          <dl className="space-y-0.5">
            {d.lookedAt && (
              <div className="truncate">
                <dt className="inline font-semibold">Looked at:</dt> <dd className="inline">{d.lookedAt.replace(/^Looked at /, "")}</dd>
              </div>
            )}
            <div className="line-clamp-2">
              <dt className="inline font-semibold">Found:</dt>{" "}
              <dd className="inline">
                {d.found.length ? (
                  <>
                    {d.found[0]}
                    {d.found.length > 1 && <span className="text-fg-2"> (+{d.found.length - 1} more)</span>}
                  </>
                ) : (
                  "Nothing new since the last time"
                )}
              </dd>
            </div>
            {d.added && (
              <div className="truncate">
                <dt className="inline font-semibold">Added:</dt> <dd className="inline">{d.added.replace(/^Added /, "")}</dd>
              </div>
            )}
          </dl>
        )}
      </div>
      <div className={`flex min-w-0 flex-col items-start gap-2 ${wide ? "" : "border-t-[1.5px] border-line pt-2"}`}>
        <p>
          <b className="font-semibold">AI or rules:</b> {d.mode}
          {d.aiCalls !== null && (
            <span className="cr-mono text-fg-2">
              {" "}
              · {d.aiCalls} AI call{d.aiCalls === 1 ? "" : "s"}
              {d.aiNote ? ` (${d.aiNote})` : ""}
            </span>
          )}
        </p>
        <Link href={d.href} className="btn-primary btn-sm w-fit" onClick={onGo}>
          {d.cta} <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </div>
    </div>
  );
}

/** Phone: closed = the core and its readout; open = the core shrinks to a small header and the team is a list, with
 *  the tapped card's explanation right under it. Same height both ways; no horizontal scroll. */
function NarrowTeam({ room, state, label, open, skeleton, onToggle, btnLabel, btnRef, readout, group, active, now, loadingCalls }: { room: Room; state: CoreState; label: string; open: boolean; skeleton: boolean; onToggle: () => void; btnLabel: string; btnRef?: React.Ref<HTMLButtonElement>; readout: React.ReactNode; group: PopoverGroup; active: TeamKey | null; now: number; loadingCalls: boolean }) {
  if (!open)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-4 py-6">
        <button ref={btnRef} type="button" className="cr-core-btn block rounded-full" aria-expanded={false} aria-label={btnLabel} onClick={onToggle} disabled={skeleton} data-cr-blob>
          <span className="cr-core-inner block">
            <ControlCore state={state} label={label} size={240} forceStatic={skeleton} decorative />
          </span>
        </button>
        {readout}
      </div>
    );
  return (
    <div>
      <div className="flex items-center gap-3 border-b border-[var(--cr-line)] px-4 py-2">
        <button ref={btnRef} type="button" className="cr-core-btn block shrink-0 rounded-full" aria-expanded aria-controls="cr-team-n" aria-label={btnLabel} onClick={onToggle} data-cr-blob>
          <ControlCore state={state} label={label} size={56} decorative calm />
        </button>
        <span className="min-w-0 flex-1">
          <span className="cr-label block">The AI team · {room.team.length}</span>
          <span className="block truncate text-[13px] text-[var(--cr-fg-3)]">{room.waiting.urgent ? <span className="font-semibold text-[var(--cr-red)]">{room.waiting.urgent} urgent waiting</span> : "Nothing urgent"}</span>
        </span>
        <button type="button" className="btn btn-sm" onClick={onToggle} aria-controls="cr-team-n" data-cr-close>
          <X className="h-4 w-4" aria-hidden /> Close
        </button>
      </div>
      <ul id="cr-team-n" aria-label="The AI team" className="[&>li:last-child_.cr-node-flat]:rounded-b-[12px]">
        {room.team.map((c, i) => (
          <li key={c.key} className="cr-row border-b border-[var(--cr-line)] last:border-b-0" style={{ "--i": i } as React.CSSProperties}>
            <CardLink k={c.key} href={c.detail.href} group={group} active={active} hover={false} describedBy={`cr-detail-n-${c.key}`}>
              <Card n={c} now={now} hasRun={!!room.run} loadingCalls={loadingCalls} flat />
            </CardLink>
            <div id={`cr-detail-n-${c.key}`} hidden={active !== c.key} className="px-4 pb-4" data-cr-strip data-cr-insp>
              <Detail title={TITLE(c)} d={c.detail} onGo={() => group.close()} />
            </div>
          </li>
        ))}
      </ul>
    </div>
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
            <Readout label="Urgent" value={String(w.urgent)} sub="escalations, arrivals, joiners in Needs support" red={w.urgent > 0} />
            <Readout label="Can wait" value={String(w.canWait)} sub="everything else" />
          </div>
          <Link href={`/hr?as=${me.id}&section=approvals`} className="btn btn-sm mt-4 w-fit">
            Open the approval queue <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </>
      )}
    </Section>
  );
}

const msText = (n: number | null) => (n === null ? "—" : n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${n} ms`);

/** Honest tracing status: "on" only when the server's LAST export to Langfuse succeeded; an error shows its masked reason. */
export function tracingText(s: TracingStatus | null): string {
  // The chip stays short; an error's reason is shown on its own line under the header.
  return s?.state === "error" ? "Tracing: error" : tracingStatusText(s);
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });

/** HR only: send one small test trace to Langfuse now and say whether it arrived (ok / the masked error). */
function TestTrace({ me, onTraced }: { me: Employee; onTraced?: () => void }) {
  const { post } = useData();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  if (me.role !== "hr") return null;
  const run = async () => {
    setBusy(true);
    setResult(null);
    try {
      const r = await post<{ ok: boolean; status: TracingStatus }>("/api/tracing/test", { actorId: me.id });
      setResult({ ok: r.ok, text: r.ok ? "Test trace sent — look for “Tracing test” in Langfuse" : `Test trace failed: ${r.status.reason ?? "unknown error"}` });
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
      onTraced?.();
    }
  };
  return (
    <span className="flex flex-wrap items-center gap-2">
      <ProgressButton className="btn btn-sm" busy={busy} failed={!!result && !result.ok} onClick={run} icon={<Send className="h-4 w-4" aria-hidden />} aria-describedby={result ? "trace-test-result" : undefined} srDone="Test trace sent">
        Send test trace
      </ProgressButton>
      <span id="trace-test-result" role="status" className={`meta ${result && !result.ok ? "text-bad" : ""}`}>
        {result?.text ?? ""}
      </span>
    </span>
  );
}

function CallsToday({ room, loading = false, tracing = null, me, onTraced }: { room: Room; loading?: boolean; tracing?: TracingStatus | null; me: Employee; onTraced?: () => void }) {
  const c = room.calls;
  const total24 = c.spark.reduce((s, n) => s + n, 0);
  const v = (x: string) => (loading ? "…" : x);
  return (
    <Section
      title="AI calls today"
      subtitle={`From the AI log (ai_calls) · ${c.day} UTC · live app traffic; setup scripts counted apart`}
      icon={Sparkles}
      action={
        <span
          className={`chip normal-case tracking-normal ${tracing?.state === "on" ? "bg-accent-soft" : tracing?.state === "error" ? "bg-bad-soft" : "bg-neutral-soft"}`}
          title={
            tracing?.state === "on"
              ? "The last export to Langfuse succeeded — each AI call is sent with the same masked previews and roles as this log"
              : tracing?.state === "pending"
                ? "Langfuse keys are set; nothing has been exported yet"
                : tracing?.state === "off"
                  ? "Only the AI log in this app (ai_calls); nothing is sent to Langfuse"
                  : undefined
          }
        >
          {tracing === null ? (
            // Loading: hold the longest label's width, so the header doesn't re-wrap when the answer arrives.
            <>
              <span className="invisible" aria-hidden>
                {tracingText({ state: "off", reason: null, at: null })}
              </span>
              <span className="sr-only">Tracing status loading</span>
            </>
          ) : (
            tracingText(tracing)
          )}
        </span>
      }
    >
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Readout label="Live calls" value={v(String(c.count))} sub={loading ? "Loading the AI log…" : `+ ${c.cacheHits} cache hits${c.setup ? ` · ${c.setup} setup (not app traffic)` : ""}`} />
        <Readout label="Median" value={v(msText(c.p50))} sub="latency" />
        <Readout label="Fallbacks" value={v(String(c.fallbacks))} sub="rules answered" />
        <Readout label="Rejected" value={v(String(c.rejects))} sub="failed the checks" red={!loading && c.rejects > 0} />
      </div>
      <div className="mt-4">
        <div className="label mb-1.5">Last 24 h · calls per hour</div>
        {/* Same height with or without bars, so nothing moves when the log arrives. */}
        <div className="h-[72px]">{loading ? <div className="skeleton h-12 rounded" aria-hidden /> : total24 ? <Spark values={c.spark} /> : <p className="meta">No AI calls in the last 24 hours.</p>}</div>
      </div>
      {/* Tracing: the last export's result (an error with its masked reason) and HR's test button. Fixed min height. */}
      <div className="mt-3 flex min-h-[36px] flex-wrap items-center justify-between gap-2 border-t-[1.5px] border-line pt-3">
        <p className={`meta ${tracing?.state === "error" ? "text-bad" : ""}`}>
          {tracing === null
            ? "Langfuse: checking…"
            : tracing.state === "error"
              ? `Last Langfuse export failed${tracing.at ? ` at ${clock(tracing.at)}` : ""}: ${tracing.reason ?? "unknown error"}`
              : tracing.state === "on"
                ? `Last Langfuse export succeeded${tracing.at ? ` at ${clock(tracing.at)}` : ""}`
                : tracing.state === "pending"
                  ? "Langfuse keys set · no export yet"
                  : "Langfuse not set up — the AI log here is the only record"}
        </p>
        {tracing && tracing.state !== "off" && <TestTrace me={me} onTraced={onTraced} />}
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
    calls: { count: 0, setup: 0, cacheHits: 0, p50: null, fallbacks: 0, rejects: 0, spark: [], day: "" },
    agents: NODE_META.map((m) => ({ ...m, lastAt: null, status: "loading", value: "Loading…", waiting: 0, urgent: 0, alert: false, hero: null, unit: "", breakdown: null, detail: loadingDetail(m.key) })),
    team: [],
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

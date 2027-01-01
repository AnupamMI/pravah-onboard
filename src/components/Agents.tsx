"use client";
// "What your AI team found" (the agent board, in plain words) and the approval queue (people decide on suggestions).
// Wording and grouping: src/lib/agents/plain.ts. Approve waits 10 s for Undo: src/lib/client/deferred.ts.
import { StrategyLine } from "./OutcomeLearning";
import { slotLabel } from "@/lib/meetings";
import { ArrowRight, ArrowUpRight, BellRing, Bot, CalendarClock, CalendarPlus, Check, CheckCheck, Filter, HeartPulse, HelpCircle, Inbox, Info, Lightbulb, Loader2, LogOut, Pencil, Play, Route, Sparkles, Undo2, Workflow, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { approvalsQuery, autopilotRunSummary, autoQuery, approveEffect, approveLabel, foundLines, parseAutoFilter, parseJoinerFilter, isBulkReminder, isUrgent, needsOtherApprover, parseQueueFilter, PLAIN_BAND, plainSteps, plainTitle, QUEUE_FILTERS, queueGroups, rowAction, type QueueFilter, type QueueGroup } from "@/lib/agents/plain";
import { decidedFor, runsFor } from "@/lib/agents/view";
import { AUTOPILOT_NAME, autopilotClass, isAutoApproved } from "@/lib/autopilot";
import type { Band } from "@/lib/health";
import { useData } from "@/lib/client/data";
import { setInFlight } from "@/lib/client/runInFlight";
import { UNDO_MS } from "@/lib/client/deferred";
import { formatDate } from "@/lib/dates";
import { COUNTS_NOTE, REJECT_REASONS, rejectLabel, type RejectReason } from "@/lib/rejectReasons";
import { EXIT_STATE_LABEL, exitOf, exitState } from "@/lib/exits";
import type { Employee, Nudge, NudgeSignal, PlanChange, Snapshot } from "@/lib/types";
import { GlidePill, ProgressButton } from "./Motion";
import { Tip, TipBody } from "./Tip";
import { Avatar, Chevron, Collapse, Empty, Section } from "./ui";

// ------------------------------------------------------------------ agent identity
type AgentKey = "coordinator" | "journey" | "nudge" | "risk" | "insight" | "triage";
const AGENT_META: Record<AgentKey, { label: string; short: string; icon: LucideIcon; role: string }> = {
  coordinator: { label: "Coordinator", short: "Coordinator", icon: Workflow, role: "Starts runs, enforces the guards, collects proposals." },
  journey: { label: "Journey agent", short: "Journey", icon: Route, role: "Picks the template and proposes plan changes." },
  nudge: { label: "Follow-up agent", short: "Follow-up", icon: BellRing, role: "Finds late work, the right owner and tone, drafts reminders and escalations." },
  risk: { label: "Risk agent", short: "Risk", icon: HeartPulse, role: "Recomputes health with the rules and reports band changes." },
  insight: { label: "Analyst agent", short: "Analyst", icon: Lightbulb, role: "Finds feedback themes with evidence quotes." },
  triage: { label: "Helpdesk agent", short: "Helpdesk", icon: Filter, role: "Sorts anonymous questions (answered from documents, sent to HR, merged or held) and screens Joiner Circle posts." },
};
const isAgent = (a: string): a is AgentKey => a in AGENT_META;

export function AgentChip({ agent, short = false }: { agent: string; short?: boolean }) {
  const key: AgentKey = isAgent(agent) ? agent : "coordinator";
  const m = AGENT_META[key];
  const Icon = m.icon;
  return (
    <span className="chip" style={{ background: `var(--agent-${key}-soft)` }}>
      <Icon className="h-3 w-3" style={{ color: `var(--agent-${key})` }} strokeWidth={2.5} aria-hidden />
      {short ? m.short : m.label}
    </span>
  );
}

// ------------------------------------------------------------------ time helpers
function useNow(ms = 10_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function ago(iso: string, now: number) {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

// ------------------------------------------------------------------ run trigger

export function useRunAgents(me: Employee) {
  const { post } = useData();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (trigger: "manual" | "time_slider" = "manual", detail?: string) => {
    setBusy(true);
    setInFlight(1);
    setErr(null);
    try {
      await post("/api/agents/run", { actorId: me.id, trigger, detail });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
      setInFlight(-1);
    }
  };
  return { run, busy, err };
}

// ------------------------------------------------------------------ First-time explainer
const EXPLAINER_KEY = (role: string) => `pravah.ai-explainer.${role}.v1`;

/** "How your AI team works" — opened from the "?" in the panel header (the first-visit welcome already covers the basics). */
function useExplainer(role: string) {
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
    try {
      localStorage.setItem(EXPLAINER_KEY(role), "seen");
    } catch {
      /* ignore */
    }
  };
  return { open, toggle: () => (open ? close() : setOpen(true)), close };
}

function AiExplainer({ onClose }: { onClose: () => void }) {
  const steps = [
    { title: "The agents look", body: "Every time something changes, a small team of AI helpers checks each joiner's tasks, feedback and dates." },
    { title: "They suggest", body: "If someone needs a hand, they suggest a reminder or a change to the plan — and draft the message." },
    { title: "You decide", body: "Nothing is sent and no plan changes until you approve. You can edit the wording or say “Not now”." },
  ];
  return (
    <div className="panel mb-4 bg-accent-soft p-4" role="region" aria-label="How your AI team works">
      <div className="mb-3 flex items-start justify-between gap-3">
        <h3 className="font-display text-[17px] font-bold">How your AI team works</h3>
        <button type="button" className="btn btn-sm" onClick={onClose}>
          Got it
        </button>
      </div>
      <ol className="grid grid-cols-1 gap-3 @min-[560px]:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.title} className="flex gap-3">
            <span className="num grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 border-edge bg-surface text-[14px] font-bold" aria-hidden>
              {i + 1}
            </span>
            <span className="text-[14px] leading-5">
              <b className="block font-semibold">{s.title}</b>
              {s.body}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// ------------------------------------------------------------------ AI status orb
type OrbState = "idle" | "working" | "done";

/** Small flat "AI status" orb: idle (grey), working (spinning dashed ring), done (teal with a check). CSS only. */
function AiOrb({ state }: { state: OrbState }) {
  return (
    <span className={`ai-orb ai-orb-${state}`} aria-hidden>
      {state === "done" && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
    </span>
  );
}

// ------------------------------------------------------------------ Agent board → "What your AI team found"
const BAND_CHIP: Record<Band, string> = { needs_support: "bg-bad-soft", watch: "bg-warn-soft", on_track: "bg-ok-soft" };

export function AgentBoard({ snap, me, className = "" }: { snap: Snapshot; me: Employee; className?: string }) {
  const runs = useMemo(() => runsFor(snap, me), [snap, me]);
  const run = runs[0];
  const { run: start, busy, err } = useRunAgents(me);
  const now = useNow(5_000);
  const lines = useMemo(() => foundLines(snap, me), [snap, me]);
  const steps = useMemo(() => (run ? plainSteps(run, snap, me) : []), [run, snap, me]);
  // "See them →" (and a click anywhere on the row) opens the Approval queue section filtered to those joiners.
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const queueHref = (ids: string[]) => `${pathname}${approvalsQuery(new URLSearchParams(params.toString()), ids)}`;
  const rowClick = (ids: string[]) => (e: React.MouseEvent) => {
    if (!ids.length || interactive(e.target)) return;
    router.push(queueHref(ids), { scroll: false });
  };
  const [how, setHow] = useState(false);
  const explainer = useExplainer(me.role);
  const working = busy || !!run?.running;
  const orb: OrbState = working ? "working" : run?.end ? "done" : "idle";
  const status = working ? "Working…" : run?.end ? `Done ${ago(run.end.created_at, now)}` : "Idle — the agents haven't looked yet";

  return (
    <Section
      title="What your AI team found"
      subtitle={me.role === "hr" ? "Who needs a hand across all joiners — the AI suggests, you decide" : "Who on your team needs a hand — the AI suggests, you decide"}
      icon={Bot}
      className={`@container ${className}`}
      id="agents"
      titleExtra={
        <button type="button" className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-fg-2 hover:bg-surface-2 hover:text-fg" aria-label="How your AI team works" aria-expanded={explainer.open} onClick={explainer.toggle}>
          <HelpCircle className="h-5 w-5" aria-hidden />
        </button>
      }
      action={
        <ProgressButton className="btn-primary btn-sm" busy={working} failed={!!err} onClick={() => start("manual")} icon={<Play className="h-4 w-4" aria-hidden />} srDone="Done — the agents have looked">
          Run agents now
        </ProgressButton>
      }
    >
      {explainer.open && <AiExplainer onClose={explainer.close} />}
      {err && <p className="mb-3 text-[14px] font-semibold text-bad" role="alert">{err}</p>}

      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="inline-flex items-center gap-2 text-[14px] font-semibold" role="status" aria-live="polite">
          <AiOrb state={orb} />
          <span>
            <span className="sr-only">AI status: </span>
            {status}
          </span>
        </span>
        {me.role === "hr" && run && (
          <Link href={`/hr/ai?as=${me.id}`} className="ml-auto inline-flex items-center gap-1 text-[14px] font-semibold text-accent-text underline-offset-2 hover:underline">
            See this run in the AI Control Room <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        )}
      </div>

      {!lines.length ? (
        <Empty title="No joiners yet">When someone joins, the AI team starts looking out for them here.</Empty>
      ) : (
        <ul className="overflow-hidden rounded-[10px] border-2 border-edge bg-surface">
          {lines.map((l) => (
            <li
              key={l.kind === "joiner" ? l.joiner.id : "on_track"}
              className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t-[1.5px] border-line px-3 py-2.5 first:border-t-0 ${(l.kind === "joiner" ? l.suggestions : l.withSuggestions.length) ? "cursor-pointer hover:bg-raised" : ""}`}
              onClick={rowClick(l.kind === "joiner" ? (l.suggestions ? [l.joiner.id] : []) : l.withSuggestions)}
              data-found={l.kind === "joiner" ? l.joiner.id : "on_track"}
            >
              {l.kind === "joiner" ? (
                <>
                  <Avatar person={l.joiner} size={28} />
                  <span className="min-w-0 flex-1 basis-40 font-semibold">{l.text}</span>
                  <span className={`chip ${BAND_CHIP[l.band]}`}>Health {l.score}</span>
                  {l.suggestions > 0 && (
                    <Link href={queueHref([l.joiner.id])} scroll={false} className="inline-flex items-center gap-1 text-[14px] font-semibold text-accent-text underline-offset-2 hover:underline" aria-label={`See ${firstName(l.joiner.name)}'s ${l.suggestions === 1 ? "suggestion" : `${l.suggestions} suggestions`} in the approval queue`} data-see-joiner={l.joiner.id}>
                      See {l.suggestions === 1 ? "it" : "them"} <ArrowRight className="h-4 w-4" aria-hidden />
                    </Link>
                  )}
                </>
              ) : (
                <>
                  <span className="flex -space-x-1.5" aria-hidden>
                    {l.joiners.slice(0, 4).map((j) => (
                      <Avatar key={j.id} person={j} size={24} />
                    ))}
                  </span>
                  <span className="min-w-0 flex-1 basis-40 text-fg-2">{l.text}</span>
                  {l.withSuggestions.length > 0 && (
                    <Link href={queueHref(l.withSuggestions)} scroll={false} className="inline-flex items-center gap-1 text-[14px] font-semibold text-accent-text underline-offset-2 hover:underline" aria-label={`See the ${l.suggestions === 1 ? "small suggestion" : `${l.suggestions} small suggestions`} in the approval queue`} data-see-joiner={l.withSuggestions.join(",")}>
                      See {l.suggestions === 1 ? "it" : "them"} <ArrowRight className="h-4 w-4" aria-hidden />
                    </Link>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {steps.length > 0 && (
        <div className="mt-4">
          <button type="button" className="label inline-flex items-center gap-1.5 hover:text-fg" aria-expanded={how} onClick={() => setHow((o) => !o)}>
            How the agents got here {how ? "▴" : "▾"}
          </button>
          <Collapse open={how}>
            <PlainSteps steps={steps} className="mt-3" />
          </Collapse>
        </div>
      )}
      <p className="meta mt-3">The AI only suggests. Nothing is sent and no plan changes until a person approves it.</p>
    </Section>
  );
}

/** "How the agents got here": the run's steps in plain sentences (src/lib/agents/plain.ts). Also on /hr/ai. */
export function PlainSteps({ steps, className = "" }: { steps: string[]; className?: string }) {
  return (
    <ol className={`space-y-1.5 border-l-2 border-line pl-4 text-[14px] leading-5 ${className}`} aria-label="How the agents got here">
      {steps.map((s, i) => (
        <li key={i} className="relative">
          <span className="absolute top-1.5 -left-[21px] h-2 w-2 rounded-full border-[1.5px] border-edge bg-surface" aria-hidden />
          {s}
        </li>
      ))}
    </ol>
  );
}

// ------------------------------------------------------------------ Approval queue
// Compact for people who aren't technical: joiners as collapsed groups (urgent first), one plain row per suggestion
// (type icon · sentence · who it goes to · urgency dot · the main button); Enter/click opens the details.
const ROLE_LABEL: Record<string, string> = { joiner: "joiner", manager: "manager", buddy: "buddy", hr: "HR", it: "IT" };
const KIND_ROW: Record<Nudge["kind"], { label: string; icon: LucideIcon }> = {
  reminder: { label: "Reminder", icon: BellRing },
  escalation: { label: "Escalation", icon: ArrowUpRight },
  plan_change: { label: "Plan change", icon: CalendarPlus },
  exit_action: { label: "Exit follow-up", icon: LogOut },
  learning: { label: "For future joiners", icon: Sparkles },
  reschedule: { label: "Reschedule", icon: CalendarClock },
};
const SOURCE_TEXT: Record<Nudge["draft_source"], string> = {
  llm: "Written by AI — please check",
  template: "Standard wording",
  edited: "Edited by a person",
};
const AI_TIP = "The AI wrote this message from facts the rules picked. Read it before approving — you can edit it.";
const DEMO_TIP = "Demo — not really sent. Approving records the message in the activity feed. No real email, Slack message or call goes out.";
const FILTER_KEYS = Object.keys(QUEUE_FILTERS) as QueueFilter[];
const FILTER_SHORT: Record<QueueFilter, string> = { "plan-change": "Plan changes", messages: "Messages", future: "Future joiners" };

const firstName = (name: string) => name.split(" ")[0];
/** "Sneha's", "Aarav and Kabir's": whose suggestions the joiner filter shows. */
const whose = (names: string[]) => `${names.length <= 1 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`}'s`;

/** The demo note is said once, at the top of the queue — not on every row. */
const noDemo = (s: string) => s.replace(/ \(demo — not really sent\)/g, "");
const LONG_MESSAGE = 150;
const interactive = (t: EventTarget | null) => t instanceof Element && !!t.closest("button, a, input, textarea, select, label");


export function ApprovalQueue({ snap, me, className = "" }: { snap: Snapshot; me: Employee; className?: string }) {
  // ?type=plan-change | messages — set by the AI Control Room nodes; "Clear" removes it.
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filter = parseQueueFilter(params.get("type"));
  const joinerParam = params.get("joiner");
  const joiners = useMemo(() => parseJoinerFilter(joinerParam), [joinerParam]);
  const joinerKey = joiners?.join(",") ?? "";
  // Autopilot ON: the latest run's summary line (and ?auto=approved | needs). With Autopilot OFF nothing changes.
  const summary = useMemo(() => autopilotRunSummary(snap, me), [snap, me]);
  const auto = summary ? parseAutoFilter(params.get("auto")) : null;
  const autoHref = (f: "approved" | "needs") => `${pathname}${autoQuery(new URLSearchParams(params.toString()), f)}`;
  /** "Show all": the same section without the joiner or Autopilot filter. */
  const allHref = (() => {
    const next = new URLSearchParams(params.toString());
    next.delete("joiner");
    next.delete("auto");
    return `${pathname}?${next.toString()}`;
  })();
  const clearFilter = () => {
    const next = new URLSearchParams(params.toString());
    next.delete("type");
    router.replace(`${pathname}?${next.toString()}#approvals`, { scroll: false });
  };
  const q = useMemo(() => queueGroups(snap, me, filter, joiners), [snap, me, filter, joiners]);
  const counts = useMemo(() => Object.fromEntries(FILTER_KEYS.map((f) => [f, queueGroups(snap, me, f).total])) as Record<QueueFilter, number>, [snap, me]);
  const filterHref = (f: QueueFilter | null) => {
    const next = new URLSearchParams(params.toString());
    next.delete("type");
    next.delete("joiner");
    next.delete("auto");
    if (f) next.set("type", f);
    const qs = next.toString();
    return `${pathname}${qs ? `?${qs}` : ""}#approvals`;
  };
  // Only kinds that have something waiting (and the current one), and only when there's a choice to make.
  const filterOptions = [null, ...FILTER_KEYS.filter((f) => counts[f] > 0 || f === filter)];

  const decided = useMemo(() => decidedFor(snap, me), [snap, me]);
  const { run: startRun, busy: runBusy } = useRunAgents(me);
  const neverRan = snap.agent_messages.length === 0;
  const [showDecided, setShowDecided] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const now = useNow();
  const groupKey = (g: QueueGroup) => (g.heading ? "future" : g.joiner.id);
  // Filtered to some joiners ("See them →" on the board): their groups start open.
  const isOpen = (g: QueueGroup) => open[groupKey(g)] ?? (q.groups.length === 1 || (!!joiners && joiners.includes(groupKey(g))));
  const shownNames = joiners ? q.groups.map((g) => firstName(g.joiner.name)) : [];

  // Filtered to some joiners: bring the queue into view once the section is on screen (after the sidebar's own
  // scroll to the top of a new section).
  useEffect(() => {
    if (!joinerKey) return;
    const t = window.setTimeout(() => {
      const el = document.getElementById(`approvals-${joinerKey.split(",")[0]}`) ?? document.getElementById("approvals");
      if (!el || el.getBoundingClientRect().height === 0) return;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "nearest" });
    }, 120);
    return () => window.clearTimeout(t);
  }, [joinerKey]);

  // Old links (#approvals-<joiner>, from before the one-section sidebar) become the filtered section link.
  useEffect(() => {
    const fromHash = () => {
      const m = /^#approvals-(.+)$/.exec(window.location.hash);
      if (!m) return;
      const next = new URLSearchParams(window.location.search);
      router.replace(`${window.location.pathname}${approvalsQuery(next, [decodeURIComponent(m[1])])}`, { scroll: false });
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, [router]);

  return (
    <Section
      title="Approval queue"
      subtitle={me.role === "hr" ? "What the AI suggests for every joiner — you decide" : "What the AI suggests for your joiners — you decide"}
      icon={Inbox}
      info="approvals"
      className={`@container ${className}`}
      id="approvals"
      action={
        <span className={`chip normal-case tracking-normal ${q.urgent ? "bg-bad-soft" : q.total ? "bg-warn-soft" : "bg-neutral-soft"}`}>
          {q.total ? `${q.urgent} urgent · ${q.canWait} can wait` : "Nothing waiting"}
        </span>
      }
    >
      {summary && (
        <p className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[10px] border-2 border-edge bg-accent-soft px-3 py-2 text-[14px]" role="status" aria-live="polite" data-autopilot-summary>
          <Bot className="h-4 w-4 shrink-0" aria-hidden />
          <b className="font-semibold" data-autopilot-text>{summary.text}</b>
          {summary.approved.length > 0 && (
            <Link href={autoHref("approved")} scroll={false} className="font-semibold text-accent-text underline underline-offset-2" data-auto-link="approved">
              See auto-approved
            </Link>
          )}
          {summary.needs > 0 && (
            <Link href={autoHref("needs")} scroll={false} className="font-semibold text-accent-text underline underline-offset-2" data-auto-link="needs">
              See what needs you
            </Link>
          )}
        </p>
      )}
      {summary && auto && (
        <p className="mb-3 flex flex-wrap items-center gap-2" role="status" data-auto-filter={auto}>
          <span className="chip bg-accent-soft normal-case tracking-normal">
            <Filter className="h-3.5 w-3.5" aria-hidden /> {auto === "approved" ? `Showing ${summary.approved.length} auto-approved` : `Showing ${summary.needs} that need${summary.needs === 1 ? "s" : ""} you`}
          </span>
          <span aria-hidden>·</span>
          <Link href={allHref} scroll={false} className="text-[14px] font-semibold text-accent-text underline underline-offset-2" data-show-all>
            Show all
          </Link>
        </p>
      )}
      {!auto && joiners && q.all > 0 && (
        <p className="mb-3 flex flex-wrap items-center gap-2" role="status" data-joiner-filter={joinerKey}>
          <span className="chip bg-accent-soft normal-case tracking-normal">
            <Filter className="h-3.5 w-3.5" aria-hidden /> {shownNames.length ? `Showing ${whose(shownNames)} ${q.total}` : "Nothing waiting for them"}
          </span>
          <span aria-hidden>·</span>
          <Link href={allHref} scroll={false} className="text-[14px] font-semibold text-accent-text underline underline-offset-2" data-show-all>
            Show all
          </Link>
        </p>
      )}
      {!joiners && !auto && q.all > 0 && filterOptions.length > 2 && (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
          <nav aria-label="Filter the suggestions" className="relative flex flex-wrap gap-1 rounded-[10px] border-2 border-edge bg-surface p-1">
            <GlidePill active={filter ?? "all"} className="rounded-[8px] bg-ink" />
            {filterOptions.map((f) => {
              const key = f ?? "all";
              const on = (filter ?? "all") === key;
              return (
                <Link
                  key={key}
                  href={filterHref(f)}
                  replace
                  scroll={false}
                  data-glide-key={key}
                  aria-current={on ? "true" : undefined}
                  className={`relative z-[1] rounded-[8px] px-3 py-1.5 text-[14px] font-semibold transition-colors ${on ? "bg-ink text-accent-fg [[data-glide=ready]_&]:bg-transparent" : "text-fg hover:bg-muted"}`}
                >
                  {f ? FILTER_SHORT[f] : "All"} <span className="font-normal">{f ? counts[f] : q.all}</span>
                </Link>
              );
            })}
          </nav>
          {filter && (
            <span className="meta" role="status">
              Showing: {QUEUE_FILTERS[filter].label} ({q.total} of {q.all})
            </span>
          )}
        </div>
      )}
      {auto === "approved" && summary ? (
        <ul className="space-y-2" aria-label="Approved by Autopilot in the last run" data-auto-approved-list>
          {summary.approved.map((n) => (
            <DecidedRow key={n.id} n={n} snap={snap} me={me} now={now} />
          ))}
        </ul>
      ) : q.total === 0 ? (
        <Empty
          title={joiners ? "Nothing waiting for them" : filter ? `No ${QUEUE_FILTERS[filter].label} waiting` : "Nothing waiting for you — all caught up"}
          action={
            neverRan ? (
              <button type="button" className="btn btn-sm" disabled={runBusy} onClick={() => void startRun()}>
                <Play className="h-4 w-4" aria-hidden /> {runBusy ? "Looking…" : "Let the AI team look now"}
              </button>
            ) : filter ? (
              <button type="button" className="btn btn-sm" onClick={clearFilter}>
                Show all suggestions
              </button>
            ) : undefined
          }
        >
          {neverRan ? "The AI team hasn't looked at your joiners yet." : "New AI suggestions will land here."}
        </Empty>
      ) : (
        <>
          <p className="mb-3 flex items-start gap-2 text-[14px] text-fg-2">
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>
              <b className="font-semibold text-fg">Demo — nothing is really sent.</b> Approving records it in the activity feed; no real email or message goes out.
            </span>
          </p>
          <div className="space-y-2.5">
            {q.groups.map((g) => (
              <QueueGroupBlock key={groupKey(g)} g={g} gid={groupKey(g)} snap={snap} me={me} now={now} open={isOpen(g)} onToggle={() => setOpen((o) => ({ ...o, [groupKey(g)]: !isOpen(g) }))} />
            ))}
          </div>
        </>
      )}
      {decided.length > 0 && !auto && (
        <div className="mt-5 border-t-[1.5px] border-line pt-4">
          <button type="button" className="label inline-flex items-center gap-1.5 hover:text-fg" aria-expanded={showDecided} onClick={() => setShowDecided((o) => !o)}>
            Recently decided ({decided.length}) {showDecided ? "▴" : "▾"}
          </button>
          <Collapse open={showDecided}>
            <ul className="mt-3 space-y-2">
              {decided.slice(0, 6).map((n) => (
                <DecidedRow key={n.id} n={n} snap={snap} me={me} now={now} />
              ))}
            </ul>
          </Collapse>
        </div>
      )}
    </Section>
  );
}

function QueueGroupBlock({ g, gid, snap, me, now, open, onToggle }: { g: QueueGroup; gid: string; snap: Snapshot; me: Employee; now: number; open: boolean; onToggle: () => void }) {
  const { approveManyLater, pending } = useData();
  const exit = g.heading ? null : exitOf(snap, g.joiner.id);
  const status = g.heading ? "Process, no one named" : exit ? EXIT_STATE_LABEL[exitState(exit, snap.today)] : PLAIN_BAND[g.band];
  const name = g.heading ?? g.joiner.name;
  const count = `${g.items.length} suggestion${g.items.length === 1 ? "" : "s"}${g.urgent ? ` (${g.urgent} urgent)` : ""}`;
  const reminders = g.items.filter((n) => isBulkReminder(n) && !pending[n.id]);
  const jf = g.joiner.name.split(" ")[0];
  const approveAll = () =>
    approveManyLater(
      reminders.map((n) => ({ key: n.id, label: approveLabel(n, snap), url: `/api/nudges/${n.id}`, body: { action: "approve", actorId: me.id } })),
      `Sending ${reminders.length} reminders for ${jf}`,
    );
  return (
    <section id={`approvals-${gid}`} aria-label={g.heading ? g.heading : `Suggestions for ${g.joiner.name}`} className="scroll-mt-[calc(var(--header-h,64px)+var(--secnav-h,0px)+16px)] rounded-[12px] border-2 border-edge bg-surface">
      <h3>
        <button type="button" className="flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2.5 text-left hover:bg-surface-2" aria-expanded={open} onClick={onToggle}>
          {g.heading ? (
            <span className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full border-2 border-edge bg-accent-soft" aria-hidden>
              <Sparkles className="h-3.5 w-3.5" />
            </span>
          ) : (
            <Avatar person={g.joiner} size={26} />
          )}
          <span className="min-w-0 flex-1">
            <span className="font-semibold">{name}</span>
            <span className="text-fg-2"> · {status} · </span>
            <span className={g.urgent ? "font-semibold text-bad" : "text-fg-2"}>{count}</span>
          </span>
          <Chevron open={open} />
        </button>
      </h3>
      <Collapse open={open}>
        <div className="space-y-2 px-3 pb-3">
          {reminders.length >= 2 && (
            <button type="button" className="btn btn-sm" onClick={approveAll}>
              <CheckCheck className="h-4 w-4" aria-hidden /> Approve all {reminders.length} reminders for {jf}
            </button>
          )}
          <ul className="space-y-2">
            {g.items.map((n) => (
              <ProposalRow key={n.id} n={n} snap={snap} me={me} now={now} urgent={isUrgent(n, g.band)} />
            ))}
          </ul>
        </div>
      </Collapse>
    </section>
  );
}

function StatusLabel({ n }: { n: Nudge }) {
  if (n.status === "sent")
    return (
      <Tip content={<TipBody title="Sent · demo" lines={[DEMO_TIP]} />}>
        <button type="button" className="chip bg-ok-soft normal-case tracking-normal" aria-label="Sent · demo, not really sent — what this means">
          Sent · demo, not really sent
        </button>
      </Tip>
    );
  if (n.status === "approved") return <span className="chip bg-accent-soft normal-case tracking-normal">{n.kind === "learning" ? "On HR's list" : n.kind === "exit_action" ? "Done" : "Plan changed"}</span>;
  if (n.status === "dismissed") return <span className="chip bg-neutral-soft normal-case tracking-normal">Not now</span>;
  return <span className="chip bg-warn-soft normal-case tracking-normal">Waiting</span>;
}

function DecidedRow({ n, snap, me, now }: { n: Nudge; snap: Snapshot; me: Employee; now: number }) {
  const { post } = useData();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const auto = isAutoApproved(n);
  const who = auto ? AUTOPILOT_NAME : (snap.employees.find((e) => e.id === n.decided_by)?.name ?? n.decided_by);
  // Undo an Autopilot approval: back to "Waiting" for a person (nothing was really sent — demo).
  const [asking, setAsking] = useState(false);
  const undoAuto = async (rejectReason: RejectReason = "other") => {
    setBusy(true);
    setErr(null);
    try {
      await post(`/api/nudges/${n.id}`, { action: "undo_auto", actorId: me.id, rejectReason });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="flex flex-wrap items-center gap-2 text-[14px]">
      <StatusLabel n={n} />
      {auto && (
        <span className="chip bg-accent-soft normal-case tracking-normal">
          <Bot className="h-3.5 w-3.5" aria-hidden /> Auto-approved by Autopilot
        </span>
      )}
      <span className="min-w-0 flex-1 truncate text-fg-2" title={n.summary}>{n.summary}</span>
      <span className="meta whitespace-nowrap">
        {who} · {n.decided_at ? ago(n.decided_at, now) : ""}
        {n.reject_reason ? ` · ${rejectLabel(n.reject_reason)}` : ""}
        {n.dismiss_reason ? ` · “${n.dismiss_reason}”` : ""}
      </span>
      {auto && !asking && (
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setAsking(true)} aria-label={`Undo Autopilot's approval: ${n.summary}`}>
          <Undo2 className="h-4 w-4" aria-hidden /> Undo
        </button>
      )}
      {auto && asking && <ReasonChoice label="Why undo? One click" busy={busy} onPick={(r) => void undoAuto(r)} onCancel={() => setAsking(false)} doneLabel="Undo" />}
      {err && (
        <span className="w-full text-[14px] font-semibold text-bad" role="alert">
          {err}
        </span>
      )}
    </li>
  );
}

function SignalBars({ items }: { items: NudgeSignal[] }) {
  const max = Math.max(1, ...items.filter((s) => s.unit !== "/ 5").map((s) => s.value));
  return (
    <ul className="space-y-1.5">
      {items.slice(0, 5).map((s) => {
        const rating = s.unit === "/ 5";
        const pct = rating ? ((6 - s.value) / 5) * 100 : (s.value / max) * 100; // low rating = long (bad) bar
        return (
          <li key={s.label} className="grid grid-cols-[minmax(0,1fr)_5rem_auto] items-center gap-2 text-[14px] @max-[420px]:grid-cols-[minmax(0,1fr)_auto]">
            <span className="truncate" title={s.label}>{s.label}</span>
            <span className="h-2 overflow-hidden rounded-full border-[1.5px] border-edge bg-surface-2 @max-[420px]:hidden" aria-hidden>
              <span className="block h-full" style={{ width: `${Math.max(6, Math.min(100, pct))}%`, background: s.unit.includes("late") || rating ? "var(--bad)" : "var(--warn)" }} />
            </span>
            <span className="num text-right font-semibold whitespace-nowrap">
              {s.value} <span className="font-normal text-fg-2">{s.unit}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Changes({ changes, snap }: { changes: PlanChange[]; snap: Snapshot }) {
  return (
    <ul className="space-y-2">
      {changes.map((c) =>
        c.op === "add" ? (
          <li key={c.task.id} className="rounded-[10px] border-[1.5px] border-line bg-raised px-3 py-2 text-[14px]">
            <span className="chip mr-1.5 bg-ok-soft">Add</span>
            <b className="font-semibold">{c.task.title}</b>
            <span className="text-fg-2">
              {" "}
              · with {snap.employees.find((e) => e.id === c.task.owner_id)?.name ?? c.task.owner_role} ({ROLE_LABEL[c.task.owner_role]}) · due {formatDate(c.task.due_date)}
            </span>
          </li>
        ) : c.op === "meeting" ? (
          <li key={c.meeting_id} className="rounded-[10px] border-[1.5px] border-line bg-raised px-3 py-2 text-[14px]">
            <span className="chip mr-1.5 bg-warn-soft">Move meeting</span>
            <b className="font-semibold">{c.title}</b>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-fg-2">
              <span className="line-through decoration-2">{slotLabel(c.from)}</span>
              <ArrowRight className="h-4 w-4" aria-label="becomes" />
              <span className="font-semibold text-fg">{slotLabel(c.to)}</span>
            </div>
            <div className="meta mt-1">
              Notices to {c.notify.map((id) => snap.employees.find((e) => e.id === id)?.name ?? id).join(", ")} · {c.why}
            </div>
          </li>
        ) : (
          <li key={c.task_id} className="rounded-[10px] border-[1.5px] border-line bg-raised px-3 py-2 text-[14px]">
            <span className="chip mr-1.5 bg-warn-soft">Move</span>
            <b className="font-semibold">{c.title}</b>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-fg-2">
              <span className="line-through decoration-2">
                {formatDate(c.from.start_date)} – {formatDate(c.from.due_date)}
              </span>
              <ArrowRight className="h-4 w-4" aria-label="becomes" />
              <span className="font-semibold text-fg">
                {formatDate(c.to.start_date)} – {formatDate(c.to.due_date)}
              </span>
            </div>
          </li>
        ),
      )}
    </ul>
  );
}

/** The one-click reason for a "no": each button decides at once. "Other" is what a plain "Not now" / "Undo" sends.
 *  Only "Wrong recommendation" counts against the strategy the agents chose (src/lib/learning.ts). */
function ReasonChoice({ label, busy, onPick, onCancel, doneLabel }: { label: string; busy: boolean; onPick: (r: RejectReason) => void; onCancel?: () => void; doneLabel?: string }) {
  return (
    <fieldset className="w-full" data-reject-reasons>
      <legend className="label">{label}</legend>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {REJECT_REASONS.map((r) => (
          <button key={r.id} type="button" className="btn btn-sm" disabled={busy} onClick={() => onPick(r.id)} data-reason={r.id}>
            {r.label}
          </button>
        ))}
        {onCancel && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
      <p className="meta mt-1">
        {COUNTS_NOTE}.{doneLabel ? ` ${doneLabel} with no reason = Other.` : ""}
      </p>
    </fieldset>
  );
}

function ProposalRow({ n, snap, me, now, urgent }: { n: Nudge; snap: Snapshot; me: Employee; now: number; urgent: boolean }) {
  const { post, approveLater, undo, pending } = useData();
  const recipient = n.recipient_id ? snap.employees.find((e) => e.id === n.recipient_id) : null;
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"view" | "edit" | "dismiss">("view");
  const [why, setWhy] = useState(false);
  const [full, setFull] = useState(false);
  const [text, setText] = useState(n.draft_text);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const kind = KIND_ROW[n.kind] ?? KIND_ROW.reminder;
  const KindIcon = kind.icon;
  const label = approveLabel(n, snap);
  const action = rowAction(n, snap);
  const title = plainTitle(n, snap, me);
  const needsOther = needsOtherApprover(n, snap, me);
  // With Autopilot on, the ones it will never take say so (rules: src/lib/autopilot.ts).
  const personOnly = snap.autopilot?.on ? autopilotClass(n) : null;
  const until = pending[n.id];
  const tick = useNow(until ? 500 : 60_000);
  // Clamped: right after the click `tick` can still be the last minute-tick, which would read as more than 10 s.
  const secs = until ? Math.min(UNDO_MS / 1000, Math.max(0, Math.ceil((until - tick) / 1000))) : 0;
  const detailsId = `nudge-${n.id}`;
  const toName = recipient ? recipient.name : n.recipient_role === "it" ? "IT Helpdesk" : ROLE_LABEL[n.recipient_role];
  const goesTo = n.kind === "learning" ? "HR's action list" : n.kind === "exit_action" ? "No message" : n.kind === "plan_change" ? `${recipient ? recipient.name.split(" ")[0] : "The joiner"}'s plan` : `To ${toName}`;
  const when = n.updated_at && n.updated_at !== n.created_at ? `updated ${ago(n.updated_at, now)}` : ago(n.created_at, now);

  const act = async (a: "edit" | "dismiss", extra: Record<string, unknown> = {}) => {
    setBusy(a);
    setErr(null);
    try {
      await post(`/api/nudges/${n.id}`, { action: a, actorId: me.id, ...extra });
      if (a === "edit") setMode("view");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  // Approve: the write waits for the undo window (src/lib/client/deferred.ts); the route and its 409 are unchanged.
  const approve = (extra: Record<string, unknown> = {}) => {
    setErr(null);
    setMode("view");
    approveLater(n.id, label, `/api/nudges/${n.id}`, { action: "approve", actorId: me.id, ...extra });
  };

  return (
    <li className={`rounded-[10px] border-[1.5px] bg-raised ${open ? "border-edge" : "border-line"} ${until ? "opacity-80" : ""}`}>
      {/* The whole row opens the details; the buttons inside it do their own thing. */}
      <div className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5" onClick={(e) => !interactive(e.target) && setOpen((o) => !o)}>
        <button type="button" className="flex min-w-0 flex-1 basis-60 items-start gap-2.5 rounded text-left" aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen((o) => !o)}>
          <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full border-[1.5px] border-edge bg-surface" aria-hidden>
            <KindIcon className="h-3.5 w-3.5" />
          </span>
          <span className="min-w-0">
            <span className="block leading-snug font-semibold">{title}</span>
            <span className="meta mt-0.5 flex flex-wrap items-center gap-x-1.5">
              <span>{kind.label}</span>
              <span aria-hidden>·</span>
              <span>{goesTo}</span>
              <span aria-hidden>·</span>
              <span>{when}</span>
            </span>
          </span>
        </button>
        <span className="ml-auto flex items-center gap-2">
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full border-[1.5px] ${urgent ? "border-bad bg-bad" : "border-line bg-surface"}`} title={urgent ? "Urgent" : "Can wait"} aria-hidden />
          <span className="sr-only">{urgent ? "Urgent" : "Can wait"}</span>
          {personOnly && !personOnly.auto && (
            <span className="chip bg-neutral-soft normal-case tracking-normal" title={`Autopilot never approves this: ${personOnly.rule}`}>
              Needs a person
            </span>
          )}
          {n.draft_source === "llm" && (
            <Tip content={<TipBody title="Written by AI — please check" lines={[AI_TIP]} />}>
              <button type="button" className="grid h-8 w-8 place-items-center rounded-full text-fg-2 hover:bg-surface-2 hover:text-fg" aria-label="Written by AI — please check">
                <Sparkles className="h-4 w-4" aria-hidden />
              </button>
            </Tip>
          )}
          {until ? (
            <>
              {/* The approve button turns into its own countdown; the bar along its bottom drains to zero. */}
              <span className="relative inline-flex min-h-9 items-center overflow-hidden rounded-[10px] border-2 border-edge bg-accent-soft px-3 text-[14px] font-semibold whitespace-nowrap" role="status">
                Approving in {secs}s…
                <span className="countdown-bar absolute inset-x-0 bottom-0 h-[3px] origin-left bg-edge" style={{ transform: `scaleX(${secs / (UNDO_MS / 1000)})` }} aria-hidden />
              </span>
              <button type="button" className="btn btn-sm" onClick={() => undo(n.id)}>
                <Undo2 className="h-4 w-4" aria-hidden /> Undo
              </button>
            </>
          ) : mode === "view" && needsOther ? (
            <span className="chip bg-warn-soft">{needsOther}</span>
          ) : mode === "view" ? (
            <button type="button" className="btn-primary btn-sm" disabled={!!busy} onClick={() => approve()}>
              <Check className="h-4 w-4" aria-hidden /> {action}
            </button>
          ) : null}
        </span>
      </div>

      <Collapse open={open}>
        <div id={detailsId} className="space-y-3 border-t-[1.5px] border-line px-3 pt-3 pb-3">
          <p className="text-[14px] leading-5">
            <b className="font-semibold">If you approve:</b> {noDemo(approveEffect(n, snap))}
          </p>
          <StrategyLine nudgeId={n.id} snap={snap} me={me} />
          <div>
            <p className="label mb-1.5">
              {n.kind === "learning" ? "Suggestion for HR" : n.kind === "exit_action" ? "What changes" : `Message to ${toName}`}
              <span className="font-normal tracking-normal normal-case"> · {SOURCE_TEXT[n.draft_source] ?? SOURCE_TEXT.template}</span>
            </p>
            {mode === "edit" ? (
              <textarea className="input min-h-28 text-[14px] leading-5" value={text} onChange={(e) => setText(e.target.value)} aria-label="Edit the message" maxLength={1500} autoFocus />
            ) : (
              <>
                <blockquote className="rounded-[10px] border-l-4 border-edge bg-surface px-3 py-2 text-[14px] leading-5 text-fg-2">
                  {/* The clamp sits inside the padding, so a third line never peeks out. */}
                  <p className={full ? "" : "line-clamp-2"}>{n.draft_text}</p>
                </blockquote>
                {n.draft_text.length > LONG_MESSAGE && (
                  <button type="button" className="mt-1 text-[14px] font-semibold text-accent-text underline-offset-2 hover:underline" aria-expanded={full} onClick={() => setFull((f) => !f)}>
                    {full ? "Show less" : "Show full message"}
                  </button>
                )}
              </>
            )}
          </div>

          <div>
            <button type="button" className="label inline-flex items-center gap-1.5 hover:text-fg" aria-expanded={why} onClick={() => setWhy((o) => !o)}>
              Why? {why ? "▴" : "▾"}
            </button>
            <Collapse open={why}>
              <div className="mt-2 space-y-3">
                <SignalBars items={n.signals?.items ?? []} />
                {n.proposed_changes && n.proposed_changes.length > 0 && <Changes changes={n.proposed_changes} snap={snap} />}
              </div>
            </Collapse>
          </div>

          {mode === "dismiss" && (
            <ReasonChoice label="Why not? One click (optional)" busy={!!busy} onPick={(r) => act("dismiss", { rejectReason: r, ...(reason.trim() ? { reason } : {}) })} />
          )}
          {mode === "dismiss" && (
            <label className="block">
              <span className="label">A note (optional)</span>
              <input className="input mt-1 text-[14px]" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Already spoke to her today" maxLength={300} autoFocus />
            </label>
          )}

          {err && (
            <p className="text-[14px] font-semibold text-bad" role="alert">
              {err}
            </p>
          )}

          {!until && (
            <div className="flex flex-wrap items-center gap-2">
              {mode === "view" ? (
                <>
                  <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => (setText(n.draft_text), setMode("edit"))}>
                    <Pencil className="h-4 w-4" aria-hidden /> Edit
                  </button>
                  <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => setMode("dismiss")}>
                    <X className="h-4 w-4" aria-hidden /> Not now
                  </button>
                </>
              ) : mode === "edit" ? (
                <>
                  {!needsOther && (
                    <button type="button" className="btn-primary btn-sm" disabled={!!busy || text.trim().length < 1} onClick={() => approve({ text })}>
                      <Check className="h-4 w-4" aria-hidden /> Save &amp; {action.charAt(0).toLowerCase()}
                      {action.slice(1)}
                    </button>
                  )}
                  <button type="button" className="btn btn-sm" disabled={!!busy || text.trim().length < 1} onClick={() => act("edit", { text })}>
                    {busy === "edit" ? <Loader2 className="spin h-4 w-4" aria-hidden /> : null} Save draft
                  </button>
                  <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => (setMode("view"), setText(n.draft_text))}>
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => act("dismiss", { rejectReason: "other", ...(reason.trim() ? { reason } : {}) })}>
                    {busy === "dismiss" ? <Loader2 className="spin h-4 w-4" aria-hidden /> : <X className="h-4 w-4" aria-hidden />} Not now
                  </button>
                  <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => setMode("view")}>
                    Cancel
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </Collapse>
    </li>
  );
}

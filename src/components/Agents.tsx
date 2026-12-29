"use client";
// "What your AI team found" (the agent board, in plain words) and the approval queue (people decide on suggestions).
// Wording and grouping: src/lib/agents/plain.ts. Approve waits 10 s for Undo: src/lib/client/deferred.ts.
import { ArrowRight, BellRing, Bot, Check, Filter, HeartPulse, HelpCircle, Inbox, Lightbulb, Loader2, Pencil, Play, Route, Sparkles, Undo2, Workflow, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AGENT_RULES } from "@/lib/agentRules";
import { approveEffect, approveLabel, foundLines, isUrgent, parseQueueFilter, PLAIN_BAND, plainSteps, QUEUE_FILTERS, queueGroups } from "@/lib/agents/plain";
import { decidedFor, queueFor, runsFor } from "@/lib/agents/view";
import type { Band } from "@/lib/health";
import { useData } from "@/lib/client/data";
import { formatDate } from "@/lib/dates";
import { EXIT_STATE_LABEL, exitOf, exitState } from "@/lib/exits";
import type { Employee, Nudge, NudgeSignal, PlanChange, Snapshot } from "@/lib/types";
import { Tip, TipBody } from "./Tip";
import { Avatar, Collapse, Empty, Section, ShowAll } from "./ui";

// ------------------------------------------------------------------ agent identity
type AgentKey = "coordinator" | "journey" | "nudge" | "risk" | "insight" | "triage";
export const AGENT_META: Record<AgentKey, { label: string; short: string; icon: LucideIcon; role: string }> = {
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
// Runs started from this tab and still in flight — so the top nav's AI Control Room dot pulses at once for the person
// who pressed "Run agents now" (other viewers see the run through the snapshot).
let inFlight = 0;
const runListeners = new Set<() => void>();
const setInFlight = (d: number) => {
  inFlight = Math.max(0, inFlight + d);
  runListeners.forEach((l) => l());
};
export function useLocalRunInFlight(): boolean {
  return useSyncExternalStore(
    (l) => {
      runListeners.add(l);
      return () => runListeners.delete(l);
    },
    () => inFlight > 0,
    () => false,
  );
}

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

/** "How your AI team works" — shown once per role (this browser), reopened from the "?" in the panel header. */
function useExplainer(role: string) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    try {
      // After mount (localStorage), so the server and first client render match.
      if (!localStorage.getItem(EXPLAINER_KEY(role))) {
        const id = setTimeout(() => setOpen(true), 0);
        return () => clearTimeout(id);
      }
    } catch {
      /* private mode: just don't auto-open */
    }
  }, [role]);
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
        <button type="button" className="btn-primary btn-sm" onClick={() => start("manual")} disabled={working}>
          {working ? <Loader2 className="spin h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
          {working ? "Working…" : "Run agents now"}
        </button>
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
            <li key={l.kind === "joiner" ? l.joiner.id : "on_track"} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t-[1.5px] border-line px-3 py-2.5 first:border-t-0">
              {l.kind === "joiner" ? (
                <>
                  <Avatar person={l.joiner} size={28} />
                  <span className="min-w-0 flex-1 basis-40 font-semibold">{l.text}</span>
                  <span className={`chip ${BAND_CHIP[l.band]}`}>Health {l.score}</span>
                  {l.suggestions > 0 && (
                    <a href={`#approvals-${l.joiner.id}`} className="inline-flex items-center gap-1 text-[14px] font-semibold text-accent-text underline-offset-2 hover:underline">
                      See {l.suggestions === 1 ? "it" : "them"} <ArrowRight className="h-4 w-4" aria-hidden />
                    </a>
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
const ROLE_LABEL: Record<string, string> = { joiner: "joiner", manager: "manager", buddy: "buddy", hr: "HR", it: "IT" };
const KIND_PLAIN: Record<Nudge["kind"], { label: string; cls: string; tip: string }> = {
  reminder: { label: "Reminder", cls: "bg-neutral-soft", tip: "A friendly nudge about work that's late or coming up soon." },
  escalation: { label: "Escalation", cls: "bg-bad-soft", tip: `Required training is more than ${AGENT_RULES.ESCALATION_DAYS} days late, so HR is asked to step in.` },
  plan_change: { label: "Plan change", cls: "bg-accent-soft", tip: "Adds a task to the joiner's plan or moves dates. Nothing changes until you approve." },
  exit_action: { label: "Exit follow-up", cls: "bg-neutral-soft", tip: "A follow-up after someone leaves or won't join. It changes nothing until you approve." },
  learning: { label: "For future joiners", cls: "bg-accent-soft", tip: "The Analyst compared anonymous exit surveys with onboarding signals (rules). It's about the process — no one is named, nothing is predicted." },
};
const SOURCE_PLAIN: Record<Nudge["draft_source"], { label: string; cls: string; tip: string }> = {
  llm: { label: "Written by AI · please check", cls: "bg-accent-soft", tip: "The AI wrote this message from facts the rules picked. Read it before approving — you can edit it." },
  template: { label: "Standard wording", cls: "bg-neutral-soft", tip: "A ready-made message filled in with the facts (the AI was off or wasn't needed)." },
  edited: { label: "Edited by a person", cls: "bg-neutral-soft", tip: "Someone edited this message. The AI won't overwrite it." },
};
const DEMO_TIP = "SIMULATED. This is a demo: approving records the message in the activity feed. No real email, Slack message or call goes out.";

/** A chip with a "?" that explains it in plain words. */
function HelpChip({ label, tip, cls }: { label: string; tip: string; cls: string }) {
  return (
    <Tip content={<TipBody title={label} lines={[tip]} />}>
      <button type="button" className={`chip ${cls} normal-case tracking-normal`} aria-label={`${label} — what this means`}>
        {label}
        <span className="grid h-4 w-4 place-items-center rounded-full border-[1.5px] border-edge bg-surface text-[11px] leading-none font-bold" aria-hidden>
          ?
        </span>
      </button>
    </Tip>
  );
}

export function ApprovalQueue({ snap, me, className = "" }: { snap: Snapshot; me: Employee; className?: string }) {
  // ?type=plan-change | messages — set by the AI Control Room nodes; "Clear" removes it.
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filter = parseQueueFilter(params.get("type"));
  const clearFilter = () => {
    const next = new URLSearchParams(params.toString());
    next.delete("type");
    router.replace(`${pathname}?${next.toString()}#approvals`, { scroll: false });
  };
  const q = useMemo(() => queueGroups(snap, me, filter), [snap, me, filter]);
  const decided = useMemo(() => decidedFor(snap, me), [snap, me]);
  const [all, setAll] = useState(false);
  const [showDecided, setShowDecided] = useState(false);
  const LIMIT = 4;
  const now = useNow();
  // Show the first LIMIT cards (in group order), keeping their group headings.
  const before = q.groups.map((_, i) => q.groups.slice(0, i).reduce((s, g) => s + g.items.length, 0));
  const cap = all ? Infinity : LIMIT;
  const shown = q.groups.map((g, i) => ({ ...g, shownItems: g.items.slice(0, Math.max(0, cap - before[i])) })).filter((g) => g.shownItems.length);

  return (
    <Section
      title="Approval queue"
      subtitle={me.role === "hr" ? "What the AI suggests for every joiner — nothing happens until you decide" : "What the AI suggests for your joiners — nothing happens until you decide"}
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
      {filter && (
        <p className="mb-4 flex flex-wrap items-center gap-2 text-[14px]" role="status">
          <span className="chip bg-accent-soft normal-case tracking-normal">
            Showing: {QUEUE_FILTERS[filter].label} ({q.total} of {q.all})
          </span>
          <button type="button" className="btn btn-sm" onClick={clearFilter}>
            <X className="h-4 w-4" aria-hidden /> Clear
          </button>
        </p>
      )}
      {q.total === 0 ? (
        <Empty title={filter ? `No ${QUEUE_FILTERS[filter].label} waiting` : "Nothing waiting for you"}>When the AI suggests a reminder or a change to someone&apos;s plan, it lands here.</Empty>
      ) : (
        <>
          <div className="space-y-6">
            {shown.map((g) => (
              <section key={g.joiner.id} id={`approvals-${g.heading ? "future" : g.joiner.id}`} aria-label={g.heading ? g.heading : `Suggestions for ${g.joiner.name}`} className="scroll-mt-[calc(var(--header-h,64px)+var(--secnav-h,0px)+16px)]">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  {g.heading ? (
                    <>
                      <span className="grid h-[26px] w-[26px] place-items-center rounded-full border-2 border-edge bg-accent-soft" aria-hidden><Sparkles className="h-3.5 w-3.5" /></span>
                      <h3 className="font-semibold">{g.heading}</h3>
                      <span className="chip bg-neutral-soft normal-case tracking-normal">Process · no one named</span>
                    </>
                  ) : (
                    <>
                      <Avatar person={g.joiner} size={26} />
                      <h3 className="font-semibold">{g.joiner.name}</h3>
                      {exitOf(snap, g.joiner.id) ? (
                        <span className="chip bg-neutral-soft normal-case tracking-normal">{EXIT_STATE_LABEL[exitState(exitOf(snap, g.joiner.id)!, snap.today)]}</span>
                      ) : (
                        <span className={`chip normal-case tracking-normal ${BAND_CHIP[g.band]}`}>{PLAIN_BAND[g.band]}</span>
                      )}
                    </>
                  )}
                  <span className="meta ml-auto">
                    {g.items.length} suggestion{g.items.length === 1 ? "" : "s"}
                    {g.urgent ? ` · ${g.urgent} urgent` : ""}
                  </span>
                </div>
                <ul className="space-y-3">
                  {g.shownItems.map((n) => (
                    <ProposalCard key={n.id} n={n} snap={snap} me={me} now={now} urgent={isUrgent(n, g.band)} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
          <ShowAll total={q.total} shown={LIMIT} open={all} onToggle={() => setAll((a) => !a)} />
        </>
      )}
      {decided.length > 0 && (
        <div className="mt-5 border-t-[1.5px] border-line pt-4">
          <button type="button" className="label inline-flex items-center gap-1.5 hover:text-fg" aria-expanded={showDecided} onClick={() => setShowDecided((o) => !o)}>
            Recently decided ({decided.length}) {showDecided ? "▴" : "▾"}
          </button>
          <Collapse open={showDecided}>
            <ul className="mt-3 space-y-2">
              {decided.slice(0, 6).map((n) => (
                <DecidedRow key={n.id} n={n} snap={snap} now={now} />
              ))}
            </ul>
          </Collapse>
        </div>
      )}
    </Section>
  );
}

export function StatusLabel({ n }: { n: Nudge }) {
  if (n.status === "sent") return <HelpChip label="Sent · demo, not really sent" tip={DEMO_TIP} cls="bg-ok-soft" />;
  if (n.status === "approved") return <span className="chip bg-accent-soft normal-case tracking-normal">{n.kind === "learning" ? "On HR's list" : n.kind === "exit_action" ? "Done" : "Plan changed"}</span>;
  if (n.status === "dismissed") return <span className="chip bg-neutral-soft normal-case tracking-normal">Not now</span>;
  return <span className="chip bg-warn-soft normal-case tracking-normal">Waiting</span>;
}

function DecidedRow({ n, snap, now }: { n: Nudge; snap: Snapshot; now: number }) {
  const who = snap.employees.find((e) => e.id === n.decided_by)?.name ?? n.decided_by;
  return (
    <li className="flex flex-wrap items-center gap-2 text-[14px]">
      <StatusLabel n={n} />
      <span className="min-w-0 flex-1 truncate text-fg-2" title={n.summary}>{n.summary}</span>
      <span className="meta whitespace-nowrap">
        {who} · {n.decided_at ? ago(n.decided_at, now) : ""}
        {n.dismiss_reason ? ` · “${n.dismiss_reason}”` : ""}
      </span>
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

function ProposalCard({ n, snap, me, now, urgent }: { n: Nudge; snap: Snapshot; me: Employee; now: number; urgent: boolean }) {
  const { post, approveLater, undo, pending } = useData();
  const recipient = n.recipient_id ? snap.employees.find((e) => e.id === n.recipient_id) : null;
  const [mode, setMode] = useState<"view" | "edit" | "dismiss">("view");
  const [why, setWhy] = useState(false);
  const [text, setText] = useState(n.draft_text);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const kind = KIND_PLAIN[n.kind];
  const src = SOURCE_PLAIN[n.draft_source] ?? SOURCE_PLAIN.template;
  const label = approveLabel(n, snap);
  const until = pending[n.id];
  const tick = useNow(until ? 500 : 60_000);
  const secs = until ? Math.max(0, Math.ceil((until - tick) / 1000)) : 0;

  const act = async (action: "edit" | "dismiss", extra: Record<string, unknown> = {}) => {
    setBusy(action);
    setErr(null);
    try {
      await post(`/api/nudges/${n.id}`, { action, actorId: me.id, ...extra });
      if (action === "edit") setMode("view");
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
    <li className={`panel p-4 ${until ? "opacity-80" : ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        <HelpChip label={kind.label} tip={kind.tip} cls={kind.cls} />
        {urgent && <span className="chip bg-bad-soft normal-case tracking-normal">Urgent</span>}
        <span className="meta ml-auto whitespace-nowrap">{n.updated_at && n.updated_at !== n.created_at ? `updated ${ago(n.updated_at, now)}` : ago(n.created_at, now)}</span>
      </div>

      <p className="mt-2.5 font-semibold leading-snug">{n.summary}</p>
      <p className="mt-2 text-[14px] leading-5">
        <b className="font-semibold">If you approve:</b> {approveEffect(n, snap)}
      </p>

      <div className="mt-3">
        <div className="mb-1.5 flex flex-wrap items-center gap-2">
          <span className="label">{n.kind === "learning" ? "Suggestion for HR" : n.kind === "exit_action" ? "What changes" : `Message to ${recipient ? recipient.name : n.recipient_role === "it" ? "IT Helpdesk" : ROLE_LABEL[n.recipient_role]}`}</span>
          <HelpChip label={src.label} tip={src.tip} cls={src.cls} />
          {n.kind !== "learning" && n.kind !== "exit_action" && <HelpChip label="Demo · not really sent" tip={DEMO_TIP} cls="bg-warn-soft" />}
        </div>
        {mode === "edit" ? (
          <textarea className="input min-h-28 text-[14px] leading-5" value={text} onChange={(e) => setText(e.target.value)} aria-label="Edit the message" maxLength={1500} autoFocus />
        ) : (
          <blockquote className="rounded-[10px] border-l-4 border-edge bg-raised px-3 py-2 text-[14px] leading-5 text-fg-2">{n.draft_text}</blockquote>
        )}
      </div>

      <div className="mt-3">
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
        <label className="mt-3 block">
          <span className="label">Why not now? (optional)</span>
          <input className="input mt-1 text-[14px]" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Already spoke to her today" maxLength={300} autoFocus />
        </label>
      )}

      {err && <p className="mt-2 text-[14px] font-semibold text-bad" role="alert">{err}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {until ? (
          <>
            <span className="text-[14px] font-semibold" role="status">
              Approving in {secs}s… <span className="font-normal text-fg-2">({label})</span>
            </span>
            <button type="button" className="btn btn-sm" onClick={() => undo(n.id)}>
              <Undo2 className="h-4 w-4" aria-hidden /> Undo
            </button>
          </>
        ) : mode === "view" ? (
          <>
            <button type="button" className="btn-primary btn-sm" disabled={!!busy} onClick={() => approve()}>
              <Check className="h-4 w-4" aria-hidden /> {label}
            </button>
            <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => (setText(n.draft_text), setMode("edit"))}>
              <Pencil className="h-4 w-4" aria-hidden /> Edit
            </button>
            <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => setMode("dismiss")}>
              <X className="h-4 w-4" aria-hidden /> Not now
            </button>
          </>
        ) : mode === "edit" ? (
          <>
            <button type="button" className="btn-primary btn-sm" disabled={!!busy || text.trim().length < 1} onClick={() => approve({ text })}>
              <Check className="h-4 w-4" aria-hidden /> Save &amp; {label.charAt(0).toLowerCase()}
              {label.slice(1)}
            </button>
            <button type="button" className="btn btn-sm" disabled={!!busy || text.trim().length < 1} onClick={() => act("edit", { text })}>
              {busy === "edit" ? <Loader2 className="spin h-4 w-4" aria-hidden /> : null} Save draft
            </button>
            <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => (setMode("view"), setText(n.draft_text))}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => act("dismiss", reason.trim() ? { reason } : {})}>
              {busy === "dismiss" ? <Loader2 className="spin h-4 w-4" aria-hidden /> : <X className="h-4 w-4" aria-hidden />} Not now
            </button>
            <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => setMode("view")}>
              Cancel
            </button>
          </>
        )}
      </div>
    </li>
  );
}

/** Small count for the header: open proposals the viewer can decide. */
export function QueueBadge({ snap, me }: { snap: Snapshot; me: Employee }) {
  const n = queueFor(snap, me).length;
  if (me.role !== "hr" && me.role !== "manager") return null;
  return (
    <Tip content={<TipBody title="Approval queue" lines={[`${n} agent proposal${n === 1 ? "" : "s"} waiting for your decision.`, "Nothing is sent until you approve."]} />}>
      <a href="#approvals" className={`chip ${n ? "bg-warn-soft" : "bg-neutral-soft"} hover:brightness-95`} aria-label={`${n} to approve — approval queue`}>
        <Inbox className="h-3 w-3" aria-hidden />
        <span className="num">{n}</span>{" "}
        <span className="hidden sm:inline">to approve</span>
      </a>
    </Tip>
  );
}

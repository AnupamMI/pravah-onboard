"use client";
// Agent board (live log of the latest run) and approval queue (human decisions on agent proposals).
import { ArrowRight, BellRing, Bot, Check, HeartPulse, Inbox, Lightbulb, Loader2, Pencil, Play, Route, Workflow, X, type LucideIcon, Filter } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { TRIGGER_LABEL } from "@/lib/agents/types";
import { content, decidedFor, queueFor, runsFor, type RunView } from "@/lib/agents/view";
import { useData } from "@/lib/client/data";
import { formatDate } from "@/lib/dates";
import type { Employee, Nudge, NudgeSignal, PlanChange, Snapshot } from "@/lib/types";
import { Tip, TipBody } from "./Tip";
import { Avatar, Collapse, Empty, Section, ShowAll } from "./ui";

// ------------------------------------------------------------------ agent identity
type AgentKey = "coordinator" | "journey" | "nudge" | "risk" | "insight" | "triage";
export const AGENT_META: Record<AgentKey, { label: string; short: string; icon: LucideIcon; role: string }> = {
  coordinator: { label: "Coordinator", short: "Coordinator", icon: Workflow, role: "Starts runs, enforces the guards, collects proposals." },
  journey: { label: "Journey agent", short: "Journey", icon: Route, role: "Picks the template and proposes plan changes." },
  nudge: { label: "Nudge agent", short: "Nudge", icon: BellRing, role: "Finds late work, the right owner and tone, drafts reminders and escalations." },
  risk: { label: "Risk agent", short: "Risk", icon: HeartPulse, role: "Recomputes health with the rules and reports band changes." },
  insight: { label: "Insight agent", short: "Insight", icon: Lightbulb, role: "Finds feedback themes with evidence quotes." },
  triage: { label: "Triage agent", short: "Triage", icon: Filter, role: "Sorts anonymous questions: answered from documents, sent to HR, merged or held." },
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
    setErr(null);
    try {
      await post("/api/agents/run", { actorId: me.id, trigger, detail });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, err };
}

// ------------------------------------------------------------------ Agent board
export function AgentBoard({ snap, me, className = "" }: { snap: Snapshot; me: Employee; className?: string }) {
  const runs = useMemo(() => runsFor(snap, me), [snap, me]);
  const [pick, setPick] = useState<string | null>(null);
  const run = runs.find((r) => r.run_id === pick) ?? runs[0];
  const { run: start, busy, err } = useRunAgents(me);
  const now = useNow();

  return (
    <Section
      title="Agent board"
      subtitle={me.role === "hr" ? "What the agent team did in the latest run — live" : "What the agents found about your joiners — live"}
      icon={Bot}
      info="agents"
      className={`@container ${className}`}
      id="agents"
      action={
        <button type="button" className="btn-primary btn-sm" onClick={() => start("manual")} disabled={busy || run?.running}>
          {busy || run?.running ? <Loader2 className="spin h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
          {busy || run?.running ? "Running…" : "Run agents now"}
        </button>
      }
    >
      {err && <p className="mb-3 text-[14px] font-semibold text-bad" role="alert">{err}</p>}
      {!run ? (
        <Empty title="No agent runs yet">Press “Run agents now”, or move the time slider — the Coordinator wakes the agents and their messages appear here.</Empty>
      ) : (
        <>
          <RunHeader run={run} runs={runs} now={now} onPick={setPick} />
          <BoardLines key={run.run_id} run={run} now={now} />
          <p className="meta mt-3">Agents only propose. Nothing is sent and no plan changes until a person approves it in the queue.</p>
        </>
      )}
    </Section>
  );
}

function RunHeader({ run, runs, now, onPick }: { run: RunView; runs: RunView[]; now: number; onPick: (id: string) => void }) {
  const end = run.end ? content(run.end) : null;
  const llm = end?.llm;
  const cell = "min-w-0 rounded-[10px] border-[1.5px] border-line bg-raised px-3 py-2";
  return (
    <div className="mb-4 space-y-3">
      <div className="grid grid-cols-2 gap-2 @min-[560px]:grid-cols-4">
        <div className={cell}>
          <div className="label">Run</div>
          <div className="truncate font-mono text-[14px]" title={run.run_id}>{run.run_id.replace(/^run_/, "#")}</div>
        </div>
        <div className={cell}>
          <div className="label">Trigger</div>
          <div className="truncate text-[14px] font-semibold" title={run.detail ?? undefined}>
            {TRIGGER_LABEL[run.trigger]}
            {run.detail && <span className="font-normal text-fg-2"> · {run.detail}</span>}
          </div>
        </div>
        <div className={cell}>
          <div className="label">Duration</div>
          <div className="num text-[14px] font-semibold">
            {run.running ? (
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="spin h-4 w-4" aria-hidden /> running
              </span>
            ) : (
              `${((end?.duration_ms ?? 0) / 1000).toFixed(1)} s`
            )}
          </div>
        </div>
        <div className={cell}>
          <div className="label">Proposals</div>
          <div className="num text-[14px] font-semibold">
            {run.proposals}
            <span className="font-normal text-fg-2"> {end ? `· ${end.created ?? 0} new` : ""}</span>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-[14px] text-fg-2">
        <span>Started {ago(run.start.created_at, now)}</span>
        {llm && (
          <Tip content={<TipBody title="Who wrote what" lines={["Rules decided every fact, number and recipient.", llm.drafts === "llm" ? `The LLM worded ${end?.llm_drafts ?? ""} drafts in one call.` : llm.drafts === "template" ? "Drafts use templates (AI offline or the call failed)." : "No new drafts were needed.", llm.insight === "llm" ? "The Insight agent's summary was written by the LLM." : llm.insight === "unchanged" ? "Feedback unchanged — no Insight LLM call." : llm.insight === "rules" ? "Insight summary from rules." : null]} />}>
            <button type="button" className={`chip ${llm.drafts === "llm" || llm.insight === "llm" ? "bg-accent-soft" : "bg-neutral-soft"}`}>
              {llm.drafts === "llm" || llm.insight === "llm" ? "LLM wording" : llm.drafts === "template" ? "AI offline · templates" : "Rules only"}
            </button>
          </Tip>
        )}
        {end?.limited && <span className="chip bg-warn-soft">Message limit reached</span>}
        {runs.length > 1 && (
          <label className="ml-auto inline-flex items-center gap-1.5">
            <span className="sr-only">Show run</span>
            <select className="select py-1 text-xs" value={run.run_id} onChange={(e) => onPick(e.target.value)}>
              {runs.slice(0, 8).map((r, i) => (
                <option key={r.run_id} value={r.run_id}>
                  {i === 0 ? "Latest run" : `${TRIGGER_LABEL[r.trigger]} · ${ago(r.start.created_at, now)}`}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    </div>
  );
}

const TO_LABEL: Record<string, string> = { triage: "Triage", coordinator: "Coordinator", journey: "Journey", nudge: "Nudge", risk: "Risk", insight: "Insight", queue: "Approval queue", all: "everyone" };

function BoardLines({ run, now }: { run: RunView; now: number }) {
  // Lines already present when the board mounts don't animate; lines that arrive live slide in.
  // (A CSS animation plays once when its element mounts, so keeping the class on later renders is harmless.)
  const [initial] = useState(() => new Set(run.lines.map((l) => l.id)));
  const fresh = run.lines.filter((l) => !initial.has(l.id)).map((l) => l.id);

  return (
    <ol className="space-y-0 overflow-hidden rounded-[10px] border-2 border-edge bg-surface" aria-live="polite" aria-label="Agent messages">
      {run.lines.map((m, i) => {
        const c = content(m);
        const kind = c.type;
        const lead = kind === "run_start" || kind === "run_end";
        return (
          <li key={m.id} className={`flex flex-wrap gap-x-3 gap-y-1 border-t-[1.5px] border-line px-3 py-2.5 first:border-t-0 ${lead ? "bg-raised" : ""} ${fresh.includes(m.id) ? "line-in" : ""}`} style={fresh.includes(m.id) ? { animationDelay: `${Math.min(i, 6) * 30}ms` } : undefined}>
            <div className="flex w-[7.5rem] shrink-0 flex-col items-start gap-1 @max-[480px]:w-full @max-[480px]:flex-row @max-[480px]:items-center @max-[480px]:gap-2">
              <AgentChip agent={m.from_agent} short />
              <span className="inline-flex items-center gap-1 text-[12px] text-fg-3">
                <ArrowRight className="h-3 w-3" aria-hidden />
                <span className="sr-only">to</span>
                {TO_LABEL[m.to_agent] ?? m.to_agent}
              </span>
            </div>
            <p className={`min-w-0 flex-1 basis-48 text-[14px] leading-5 ${c.limit ? "font-semibold text-warn" : ""} ${kind === "run_end" ? "font-semibold" : ""}`}>
              <span className="sr-only">{AGENT_META[isAgent(m.from_agent) ? m.from_agent : "coordinator"].label}: </span>
              {c.text}
            </p>
            <time className="shrink-0 pt-0.5 text-[12px] whitespace-nowrap text-fg-3" dateTime={m.created_at}>
              {ago(m.created_at, now)}
            </time>
          </li>
        );
      })}
      {run.running && (
        <li className="flex items-center gap-2 border-t-[1.5px] border-line px-3 py-2.5 text-[14px] text-fg-2">
          <Loader2 className="spin h-4 w-4" aria-hidden /> Agents are working…
        </li>
      )}
    </ol>
  );
}

// ------------------------------------------------------------------ Approval queue
const KIND_LABEL: Record<Nudge["kind"], { label: string; cls: string }> = {
  reminder: { label: "Reminder", cls: "bg-neutral-soft" },
  escalation: { label: "Escalation", cls: "bg-bad-soft" },
  plan_change: { label: "Plan change", cls: "bg-accent-soft" },
};
const ROLE_LABEL: Record<string, string> = { joiner: "joiner", manager: "manager", buddy: "buddy", hr: "HR", it: "IT" };
const TONE_LABEL: Record<string, string> = { joiner: "friendly", manager: "direct", buddy: "direct", hr: "formal", it: "formal" };
const SOURCE_LABEL: Record<Nudge["draft_source"], { label: string; tip: string }> = {
  llm: { label: "LLM draft", tip: "Worded by the LLM from the facts the rules picked. Check it before approving." },
  template: { label: "Template draft", tip: "Rules-based template — the LLM was off, failed or wasn't needed." },
  edited: { label: "Edited", tip: "A person edited this text. Agents won't overwrite it." },
};

export function ApprovalQueue({ snap, me, className = "" }: { snap: Snapshot; me: Employee; className?: string }) {
  const queue = useMemo(() => queueFor(snap, me), [snap, me]);
  const decided = useMemo(() => decidedFor(snap, me), [snap, me]);
  const [all, setAll] = useState(false);
  const [showDecided, setShowDecided] = useState(false);
  const LIMIT = 4;
  const shown = all ? queue : queue.slice(0, LIMIT);
  const now = useNow();

  return (
    <Section
      title="Approval queue"
      subtitle={me.role === "hr" ? "Agent proposals for every joiner — nothing happens until you decide" : "Agent proposals for your joiners — nothing happens until you decide"}
      icon={Inbox}
      info="approvals"
      className={`@container ${className}`}
      id="approvals"
      count={queue.length}
      action={<span className={`chip ${queue.length ? "bg-warn-soft" : "bg-neutral-soft"}`}>{queue.length} waiting</span>}
    >
      {queue.length === 0 ? (
        <Empty title="Nothing waiting for approval">When the agents propose a reminder, escalation or plan change, it lands here.</Empty>
      ) : (
        <>
          <ul className="space-y-4">
            {shown.map((n) => (
              <ProposalCard key={n.id} n={n} snap={snap} me={me} now={now} />
            ))}
          </ul>
          <ShowAll total={queue.length} shown={LIMIT} open={all} onToggle={() => setAll((a) => !a)} />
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
  if (n.status === "sent")
    return (
      <Tip content={<TipBody title="Sent (SIMULATED)" lines={["Approved by a person. No real email, Slack or call is sent in this demo — the message is logged in the activity feed."]} />}>
        <button type="button" className="chip bg-ok-soft">Sent (SIMULATED)</button>
      </Tip>
    );
  if (n.status === "approved") return <span className="chip bg-accent-soft">Plan change applied</span>;
  if (n.status === "dismissed") return <span className="chip bg-neutral-soft">Dismissed</span>;
  return <span className="chip bg-warn-soft">Proposed</span>;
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
              · owner {snap.employees.find((e) => e.id === c.task.owner_id)?.name ?? c.task.owner_role} ({ROLE_LABEL[c.task.owner_role]}) · due {formatDate(c.task.due_date)}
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

function ProposalCard({ n, snap, me, now }: { n: Nudge; snap: Snapshot; me: Employee; now: number }) {
  const { post } = useData();
  const joiner = snap.employees.find((e) => e.id === n.employee_id);
  const recipient = n.recipient_id ? snap.employees.find((e) => e.id === n.recipient_id) : null;
  const [mode, setMode] = useState<"view" | "edit" | "dismiss">("view");
  const [text, setText] = useState(n.draft_text);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const kind = KIND_LABEL[n.kind];
  const src = SOURCE_LABEL[n.draft_source] ?? SOURCE_LABEL.template;


  const act = async (action: "approve" | "edit" | "dismiss", extra: Record<string, unknown> = {}) => {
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
  const approveLabel = n.kind === "plan_change" ? "Approve plan change" : "Approve & send";

  return (
    <li className="panel p-4">
      <div className="flex flex-wrap items-center gap-2">
        <AgentChip agent={n.agent} />
        <span className={`chip ${kind.cls}`}>{kind.label}</span>
        {joiner && (
          <span className="inline-flex min-w-0 items-center gap-1.5 text-[14px] font-semibold">
            <Avatar person={joiner} size={22} /> {joiner.name}
          </span>
        )}
        <span className="meta ml-auto whitespace-nowrap">{n.updated_at && n.updated_at !== n.created_at ? `updated ${ago(n.updated_at, now)}` : ago(n.created_at, now)}</span>
      </div>

      <p className="mt-2.5 font-semibold leading-snug">{n.summary}</p>

      <div className="mt-3">
        <div className="label mb-1.5">Why? · {n.signals?.trigger}</div>
        <SignalBars items={n.signals?.items ?? []} />
      </div>

      {n.proposed_changes && n.proposed_changes.length > 0 && (
        <div className="mt-3">
          <div className="label mb-1.5">Proposed changes</div>
          <Changes changes={n.proposed_changes} snap={snap} />
        </div>
      )}

      <div className="mt-3">
        <div className="mb-1.5 flex flex-wrap items-center gap-2">
          <span className="label">
            Message to {recipient ? recipient.name : n.recipient_role === "it" ? "IT Helpdesk" : ROLE_LABEL[n.recipient_role]} ({ROLE_LABEL[n.recipient_role]} · {TONE_LABEL[n.recipient_role]})
          </span>
          <Tip content={<TipBody title={src.label} lines={[src.tip]} />}>
            <button type="button" className={`chip ${n.draft_source === "llm" ? "bg-accent-soft" : "bg-neutral-soft"}`}>{src.label}</button>
          </Tip>
          <span className="chip bg-warn-soft">Simulated</span>
        </div>
        {mode === "edit" ? (
          <textarea className="input min-h-28 text-[14px] leading-5" value={text} onChange={(e) => setText(e.target.value)} aria-label="Edit the message" maxLength={1500} autoFocus />
        ) : (
          <blockquote className="rounded-[10px] border-l-4 border-edge bg-raised px-3 py-2 text-[14px] leading-5 text-fg-2">{n.draft_text}</blockquote>
        )}
      </div>

      {mode === "dismiss" && (
        <label className="mt-3 block">
          <span className="label">Reason (optional)</span>
          <input className="input mt-1 text-[14px]" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Already spoke to her today" maxLength={300} autoFocus />
        </label>
      )}

      {err && <p className="mt-2 text-[14px] font-semibold text-bad" role="alert">{err}</p>}

      <div className="mt-3 flex flex-wrap gap-2">
        {mode === "view" && (
          <>
            <button type="button" className="btn-primary btn-sm" disabled={!!busy} onClick={() => act("approve")}>
              {busy === "approve" ? <Loader2 className="spin h-4 w-4" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />} {approveLabel}
            </button>
            <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => (setText(n.draft_text), setMode("edit"))}>
              <Pencil className="h-4 w-4" aria-hidden /> Edit
            </button>
            <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => setMode("dismiss")}>
              <X className="h-4 w-4" aria-hidden /> Dismiss
            </button>
          </>
        )}
        {mode === "edit" && (
          <>
            <button type="button" className="btn-primary btn-sm" disabled={!!busy || text.trim().length < 1} onClick={() => act("approve", { text })}>
              {busy === "approve" ? <Loader2 className="spin h-4 w-4" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />} Save &amp; approve
            </button>
            <button type="button" className="btn btn-sm" disabled={!!busy || text.trim().length < 1} onClick={() => act("edit", { text })}>
              Save draft
            </button>
            <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => (setMode("view"), setText(n.draft_text))}>
              Cancel
            </button>
          </>
        )}
        {mode === "dismiss" && (
          <>
            <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => act("dismiss", reason.trim() ? { reason } : {})}>
              {busy === "dismiss" ? <Loader2 className="spin h-4 w-4" aria-hidden /> : <X className="h-4 w-4" aria-hidden />} Dismiss proposal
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
      <a href="#approvals" className={`chip ${n ? "bg-warn-soft" : "bg-neutral-soft"} hover:brightness-95`} aria-label={`Approval queue: ${n} waiting`}>
        <Inbox className="h-3 w-3" aria-hidden />
        <span className="num">{n}</span>
        <span className="hidden sm:inline">to approve</span>
      </a>
    </Tip>
  );
}

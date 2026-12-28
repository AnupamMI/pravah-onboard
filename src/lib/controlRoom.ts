// HR › AI Control Room (/hr/ai): what the core, the five agent nodes and the panels show. Pure and tested.
// Every number comes from agent runs (agent_messages), approvals (nudges) or ai_calls — nothing is invented.
// No run / no calls → null fields, and the page shows an empty state instead of placeholder numbers.
import { summariseCalls, type AiCallRow } from "./aiAudit";
import { bandsFor, plainSteps, queueGroups } from "./agents/plain";
import { content, latestInsight, runsFor, scopeIds, type RunView } from "./agents/view";
import type { Employee, Snapshot } from "./types";

export type CoreState = "idle" | "working" | "attention";
export type NodeKey = "risk" | "journey" | "nudge" | "insight" | "triage";
export type NodeStatus = "idle" | "ran" | "fallback";

export interface AgentNode {
  key: NodeKey;
  label: string;
  /** What this agent does, in a few words. */
  role: string;
  /** When it last did something (ISO), or null if never. */
  lastAt: string | null;
  status: NodeStatus;
  /** One real number in words ("1 joiner needs help"), or null when there's nothing to count yet. */
  value: string | null;
  /** True when this node's number needs a person (the one red accent). */
  alert: boolean;
}

export type RunMode = "ai" | "fallback" | "rules";

export interface ControlRoom {
  core: { state: CoreState; label: string };
  run: { run: RunView; at: string; steps: string[]; mode: RunMode; running: boolean } | null;
  waiting: { urgent: number; canWait: number; total: number };
  calls: { count: number; cacheHits: number; p50: number | null; fallbacks: number; rejects: number; spark: number[]; day: string };
  agents: AgentNode[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const latest = (xs: (string | null | undefined)[]) => xs.filter((x): x is string => !!x).sort().at(-1) ?? null;

/** Calls that reached the model — the same rule as the "Calls" tile (summariseCalls): not cache hits, not the
 *  agent-run summary rows, not fallbacks that never got to the model (budget/offline, 0 ms). */
const isCall = (r: AiCallRow) => !r.cache_hit && r.feature !== "agent_run" && !(r.outcome === "fallback" && r.latency_ms === 0);

/** Model calls per hour for the last 24 h, oldest first (24 numbers; the last is the current hour). */
export function hourlySpark(calls: AiCallRow[], nowMs: number): number[] {
  const out = new Array<number>(24).fill(0);
  const end = Math.floor(nowMs / 3_600_000); // current hour index
  for (const c of calls) {
    if (!isCall(c)) continue;
    const h = Math.floor(new Date(c.at).getTime() / 3_600_000);
    const i = 23 - (end - h);
    if (i >= 0 && i < 24) out[i]++;
  }
  return out;
}

/** How the latest run worded things: the AI, the rules because the AI failed, or the rules because nothing needed wording. */
export function runMode(run: RunView): RunMode {
  const llm = run.end ? content(run.end).llm : undefined;
  if (!llm) return "rules";
  if (llm.drafts === "llm" || llm.insight === "llm") return "ai";
  if (llm.drafts === "template" || llm.insight === "rules") return "fallback";
  return "rules";
}

export function buildControlRoom(snap: Snapshot, me: Employee, calls: AiCallRow[], nowMs: number): ControlRoom {
  const runs = runsFor(snap, me);
  const run = runs[0] ?? null;
  const q = queueGroups(snap, me);
  const ids = scopeIds(snap, me);
  const bands = bandsFor(snap, ids);
  const open = snap.nudges.filter((n) => n.status === "proposed" && ids.has(n.employee_id));
  const llm = run?.end ? content(run.end).llm : undefined;

  // Core: working while a run is in progress; red when urgent items wait for a person; otherwise idle.
  const state: CoreState = run?.running ? "working" : q.urgent > 0 ? "attention" : "idle";
  const core = { state, label: state === "working" ? "Working…" : state === "attention" ? `${plural(q.urgent, "urgent item")} waiting` : run ? "Idle" : "No runs yet" };

  const msgsFrom = (agent: string) => snap.agent_messages.filter((m) => m.from_agent === agent).map((m) => m.created_at);
  const inLatest = (agent: string) => !!run && run.lines.some((m) => m.from_agent === agent);
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const helpdeskCalls = calls.filter((c) => c.feature === "helpdesk" && !c.cache_hit).sort((a, b) => b.at.localeCompare(a.at));
  const helpdeskToday = helpdeskCalls.filter((c) => c.at.slice(0, 10) === day).length;

  const needHelp = [...bands.values()].filter((b) => b.band === "needs_support").length;
  const planChanges = open.filter((n) => n.kind === "plan_change").length;
  const drafts = open.filter((n) => n.agent === "nudge").length;
  const report = latestInsight(snap);

  const node = (key: NodeKey, label: string, role: string, lastAt: string | null, fellBack: boolean, value: string | null, alert = false): AgentNode => ({
    key,
    label,
    role,
    lastAt,
    status: !lastAt ? "idle" : fellBack ? "fallback" : "ran",
    value: lastAt ? value : null,
    alert: !!lastAt && alert,
  });

  const agents: AgentNode[] = [
    node("risk", "Risk", "Checks every joiner's health with the rules", latest(msgsFrom("risk")), false, needHelp ? `${plural(needHelp, "joiner")} ${needHelp === 1 ? "needs" : "need"} help` : "No one needs help", needHelp > 0),
    node("journey", "Journey", "Suggests changes to a joiner's plan", latest(msgsFrom("journey")) ?? (run && inLatest("coordinator") ? run.start.created_at : null), inLatest("journey") && llm?.drafts === "template", planChanges ? `${plural(planChanges, "plan change")} waiting` : "No plan changes waiting"),
    node("nudge", "Follow-up", "Drafts reminders and escalations", latest(msgsFrom("nudge")), llm?.drafts === "template", drafts ? `${plural(drafts, "draft")} waiting` : "No drafts waiting"),
    node("insight", "Analyst", "Finds themes in feedback", latest(msgsFrom("insight")), llm?.insight === "rules", report ? plural(report.themes.length, "feedback theme") : null),
    node("triage", "Helpdesk", "Sorts anonymous questions", latest([...msgsFrom("triage"), helpdeskCalls[0]?.at]), helpdeskCalls[0] ? helpdeskCalls[0].outcome === "fallback" || helpdeskCalls[0].outcome === "error" : false, `${plural(helpdeskToday, "question")} sorted by AI today`),
  ];

  const s = summariseCalls(calls, day);
  return {
    core,
    run: run ? { run, at: run.end?.created_at ?? run.start.created_at, steps: plainSteps(run, snap, me), mode: runMode(run), running: run.running } : null,
    waiting: { urgent: q.urgent, canWait: q.canWait, total: q.total },
    calls: { count: s.calls, cacheHits: s.cacheHits, p50: s.p50, fallbacks: s.fallbacks, rejects: s.rejects, spark: hourlySpark(calls, nowMs), day },
    agents,
  };
}

/** The guardrails, as enforced in code (path = where; shown as a link to the source). */
export const GUARDRAILS: { text: string; path: string | null }[] = [
  { text: "Agents never send anything on their own — every message and plan change waits for a person's approval.", path: "src/lib/server/approvals.ts" },
  { text: "At most 20 board messages per agent run.", path: "src/lib/agents/coordinator.ts" },
  { text: "POSH / harassment questions go straight to the Internal Committee — the rules catch them before any AI sees them.", path: "src/lib/triage.ts" },
  { text: "Emails, phone numbers and ID numbers are masked in the AI logs; anonymous questions carry no person id.", path: "src/lib/aiAudit.ts" },
  { text: "People win conflicts: if someone else decided first, the later change is refused (409) and nothing is written.", path: "src/lib/server/approvals.ts" },
  { text: "Rules decide every number (progress, health, overdue); the AI only words, summarises and drafts.", path: "src/lib/rules.ts" },
];

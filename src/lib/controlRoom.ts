// HR › AI Control Room (/hr/ai): what the core, the five agent nodes, their popovers and the panels show. Pure, tested.
// Every number comes from agent runs (agent_messages), approvals (nudges) or ai_calls — nothing is invented.
// No run / no calls → null fields, and the page shows an empty state instead of placeholder numbers.
import { isSetupCall, summariseCalls, type AiCallRow } from "./aiAudit";
import { bandsFor, plainStepsTagged, queueGroups, QUEUE_FILTERS, type PlainStep } from "./agents/plain";
import { content, inQueueScope, latestInsight, runsFor, scopeIds, type RunView } from "./agents/view";
import type { TeamKey } from "./teamLayout";
import type { Employee, Snapshot } from "./types";

export type CoreState = "idle" | "working" | "attention";
export type NodeKey = "risk" | "journey" | "nudge" | "insight" | "triage";
export type NodeStatus = "idle" | "ran" | "fallback" | "on_demand" | "loading";

/** What a node's (or the core's) popover says about its last run, and where its button goes. */
export interface NodeDetail {
  /** What it does, one plain sentence. */
  does: string;
  /** Last run: what it looked at, what it found, what it added. */
  lookedAt: string | null;
  found: string[];
  added: string | null;
  /** AI or rules, for this run. */
  mode: string;
  /** AI calls in this run (Helpdesk: today), or null when it never calls the AI. */
  aiCalls: number | null;
  aiNote: string | null;
  href: string;
  cta: string;
}

export interface AgentNode {
  key: NodeKey;
  label: string;
  /** What this agent does, in a few words. */
  role: string;
  /** When it last ran (ISO) — the latest run it took part in, even if it had nothing new to say — or null if never. */
  lastAt: string | null;
  status: NodeStatus;
  /** One real number in words ("1 joiner needs support"), or null when there's nothing to count yet. */
  value: string | null;
  /** Open suggestions from this agent waiting for a person (the nodes add up to the approval-queue total). */
  waiting: number;
  /** Items in the approval queue from this agent that are urgent (Risk: joiners who need help). */
  urgent: number;
  /** True when this node has urgent items (red LED and connector). */
  alert: boolean;
  /** The card's face: the hero number, a short label under it, a one-line breakdown. Same data as `value`. */
  hero: number | null;
  unit: string;
  breakdown: string | null;
  detail: NodeDetail;
}

export type RunMode = "ai" | "fallback" | "rules";

/** A card in the open AI team: the Coordinator (key "core") or one of the five agents — same shape and design. */
export type TeamCard = Omit<AgentNode, "key"> & { key: TeamKey };

export interface ControlRoom {
  core: { state: CoreState; label: string; detail: NodeDetail };
  run: { run: RunView; at: string; steps: string[]; mode: RunMode; running: boolean } | null;
  waiting: { urgent: number; canWait: number; total: number; byAgent: Record<string, number> };
  /** count: live app calls today; setup: setup-script calls today (shown apart). */
  calls: { count: number; setup: number; cacheHits: number; p50: number | null; fallbacks: number; rejects: number; spark: number[]; day: string };
  agents: AgentNode[];
  /** The six cards of the open team: the Coordinator first, then the five agents. */
  team: TeamCard[];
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
    if (!isCall(c) || isSetupCall(c)) continue; // live traffic only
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

/** Which agents took part in a run. Every run checks Risk → Journey → Follow-up; full runs add the Analyst
 *  (the start line names them). An agent with nothing new to say still ran. */
export function runAgentsIn(run: RunView): Set<NodeKey> {
  const start = content(run.start).text ?? "";
  const out = new Set<NodeKey>(["risk", "journey", "nudge"]);
  if (/Analyst/.test(start) || run.lines.some((m) => m.from_agent === "insight")) out.add("insight");
  if (run.lines.some((m) => m.from_agent === "triage")) out.add("triage");
  return out;
}

/** Where each node (and the core) leads. Section ids are the slugs of their titles (Section in ui.tsx). */
export function nodeHref(key: NodeKey | "core", me: Pick<Employee, "id">): string {
  const as = `as=${encodeURIComponent(me.id)}`;
  switch (key) {
    case "core":
      return "#last-run";
    case "risk":
      return `/hr?${as}&health=needs-help&section=risks-and-onboarding-health`;
    case "journey":
      return `/hr?${as}&type=plan-change&section=approvals`;
    case "nudge":
      return `/hr?${as}&type=messages&section=approvals`;
    case "insight":
      return `/hr?${as}&section=ai-summary-and-interventions`;
    case "triage":
      return `/hr?${as}&section=anonymous-questions`;
  }
}

/** The five agents around the core, in order: name and what they do in a few words. */
export const NODE_META: { key: NodeKey; label: string; role: string }[] = [
  { key: "risk", label: "Risk", role: "Checks every joiner's health with the rules" },
  { key: "journey", label: "Journey", role: "Suggests plan changes and 1:1s" },
  { key: "nudge", label: "Follow-up", role: "Drafts reminders and escalations" },
  { key: "insight", label: "Analyst", role: "Finds themes in feedback" },
  { key: "triage", label: "Helpdesk", role: "Sorts anonymous questions, screens Circle posts" },
];
const META = Object.fromEntries(NODE_META.map((m) => [m.key, m])) as Record<NodeKey, (typeof NODE_META)[number]>;

export const DOES: Record<NodeKey | "core", string> = {
  core: "The Coordinator starts each run, wakes the other agents in order, enforces the guardrails and collects their suggestions for a person to decide.",
  risk: "Works out every joiner's health score with fixed rules and flags anyone in Needs support — it never uses the AI.",
  journey: "Suggests changes to a joiner's plan (like a buddy check-in) or a 1:1 conversation when expectations don't match.",
  nudge: "Finds late or upcoming work, picks the right person and drafts a reminder — or an escalation to HR for required training.",
  insight: "Reads all the feedback and surveys and groups what people say into themes, with quotes as evidence.",
  triage: "Sorts each anonymous question: answers it from the documents, sends it to HR, merges duplicates or holds it.",
};
export const CTA: Record<NodeKey | "core", string> = {
  core: "Open the last run",
  risk: "Open joiners in Needs support",
  journey: "Open plan changes",
  nudge: "Open messages & escalations",
  insight: "Open the feedback themes",
  triage: "Open anonymous questions",
};
const DRAFTS_MODE: Record<string, string> = { llm: "The AI wrote the wording; the rules chose every fact", template: "Rules fallback — the AI was unavailable, so standard wording was used", "none-needed": "Rules only — nothing new needed wording" };
const INSIGHT_MODE: Record<string, string> = { llm: "The AI wrote the summary from themes the rules picked", rules: "Rules fallback — the summary came from the rules", unchanged: "Rules only — no new feedback, nothing to re-summarise", skipped: "Skipped in this run" };

export function buildControlRoom(snap: Snapshot, me: Employee, calls: AiCallRow[], nowMs: number): ControlRoom {
  const runs = runsFor(snap, me);
  const run = runs[0] ?? null;
  const q = queueGroups(snap, me);
  const ids = scopeIds(snap, me);
  const bands = bandsFor(snap, ids);
  const open = snap.nudges.filter((n) => n.status === "proposed" && inQueueScope(n, me, ids));
  const llm = run?.end ? content(run.end).llm : undefined;
  const steps: PlainStep[] = run ? plainStepsTagged(run, snap, me) : [];
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const runCalls = run ? calls.filter((c) => c.run_id === run.run_id && isCall(c)) : [];

  const byAgent: Record<string, number> = {};
  for (const n of open) byAgent[n.agent] = (byAgent[n.agent] ?? 0) + 1;

  // Core: working while a run is in progress; red when urgent items wait for a person; otherwise idle.
  const state: CoreState = run?.running ? "working" : q.urgent > 0 ? "attention" : "idle";
  const label = state === "working" ? "Working…" : state === "attention" ? `${plural(q.urgent, "urgent item")} waiting` : run ? "Idle" : "No runs yet";

  // When each agent last ran: the latest run it took part in (end time), or its own latest line, whichever is later.
  const lastRunOf = (key: NodeKey) => {
    const r = runs.find((x) => runAgentsIn(x).has(key));
    return r ? (r.end?.created_at ?? r.start.created_at) : null;
  };
  const own = (agent: string) => snap.agent_messages.filter((m) => m.from_agent === agent).map((m) => m.created_at);
  const helpdeskCalls = calls.filter((c) => c.feature === "helpdesk" && !c.cache_hit).sort((a, b) => b.at.localeCompare(a.at));
  const circleScreened = (snap.circle_screens ?? []).length;
  const circleFlagged = (snap.circle_screens ?? []).filter((c) => c.flagged).length;
  const helpdeskToday = helpdeskCalls.filter((c) => c.at.slice(0, 10) === day && isCall(c)).length;

  const newBy = (agent: string) => (run ? open.filter((n) => n.run_id === run.run_id && n.agent === agent && n.created_at >= run.start.created_at).length : 0);
  const added = (agent: string) => {
    const n = newBy(agent);
    return n ? `Added ${plural(n, "new suggestion")} to the approval queue` : "Added nothing new to the queue";
  };
  const stepsOf = (agent: string) => steps.filter((s) => s.agent === agent).map((s) => s.text);
  const lookedAt = steps.find((s) => s.agent === "coordinator" && s.text.startsWith("Looked at"))?.text ?? null;
  const draftCalls = runCalls.filter((c) => c.feature === "agent_draft").length;

  const needHelp = [...bands.values()].filter((b) => b.band === "needs_support").length;
  const planChanges = open.filter((n) => n.agent === "journey" && n.kind === "plan_change").length;
  const journeyNotes = (byAgent.journey ?? 0) - planChanges;
  const report = latestInsight(snap);

  const detail = (key: NodeKey, d: Omit<NodeDetail, "does" | "href" | "cta">): NodeDetail => ({ does: DOES[key], href: nodeHref(key, me), cta: CTA[key], ...d });
  const inRun = (key: NodeKey) => !!run && runAgentsIn(run).has(key);
  const noRun = { lookedAt: null, found: [], added: null };

  const node = (key: NodeKey, lastAt: string | null, fellBack: boolean, value: string | null, waiting: number, d: NodeDetail, onDemand = false): AgentNode => {
    const f = face[key];
    const shown = !!lastAt || onDemand;
    return {
      key,
      label: META[key].label,
      role: META[key].role,
      lastAt,
      status: !lastAt ? (onDemand ? "on_demand" : "idle") : fellBack ? "fallback" : "ran",
      value: lastAt ? value : onDemand ? "Runs when someone asks a question" : null,
      waiting,
      urgent: lastAt ? f.urgent : 0,
      alert: !!lastAt && f.urgent > 0,
      hero: shown ? f.hero : null,
      unit: f.unit,
      breakdown: shown ? f.breakdown : null,
      detail: d,
    };
  };

  const journeyWaiting = byAgent.journey ?? 0;
  const nudgeWaiting = byAgent.nudge ?? 0;
  const bandCount = (b: string) => [...bands.values()].filter((x) => x.band === b).length;
  const journeyUrgent = queueGroups(snap, me, "plan-change").urgent;
  const nudgeUrgent = queueGroups(snap, me, "messages").urgent;
  const themes = report ? report.themes.length : null;
  const face: Record<NodeKey, { hero: number | null; unit: string; breakdown: string | null; urgent: number }> = {
    risk: { hero: needHelp, unit: needHelp === 1 ? "joiner needs support" : "joiners need support", breakdown: `${bandCount("watch")} Watch · ${bandCount("on_track")} On track`, urgent: needHelp },
    journey: { hero: journeyWaiting, unit: "waiting", breakdown: journeyWaiting ? [planChanges && plural(planChanges, "plan change"), journeyNotes && plural(journeyNotes, "1:1", "1:1s")].filter(Boolean).join(" · ") : null, urgent: journeyUrgent },
    nudge: { hero: nudgeWaiting, unit: nudgeWaiting === 1 ? "draft waiting" : "drafts waiting", breakdown: nudgeWaiting ? `${nudgeUrgent} urgent · ${nudgeWaiting - nudgeUrgent} can wait` : null, urgent: nudgeUrgent },
    insight: { hero: themes, unit: themes === 1 ? "feedback theme" : "feedback themes", breakdown: report ? "with quotes as evidence" : null, urgent: 0 },
    triage: { hero: helpdeskToday, unit: "sorted by AI today", breakdown: `Runs when a question or Circle post is sent · Circle: ${plural(circleScreened, "post")} screened, ${circleFlagged} flagged`, urgent: 0 },
  };
  const agents: AgentNode[] = [
    node(
      "risk",
      latest([lastRunOf("risk"), ...own("risk")]),
      false,
      needHelp ? `${plural(needHelp, "joiner")} ${needHelp === 1 ? "needs" : "need"} support` : "No one needs support",
      0,
      detail("risk", { ...(inRun("risk") ? { lookedAt, found: stepsOf("risk"), added: "Adds no suggestions itself — it tells the others who needs support" } : noRun), mode: "Rules only, always", aiCalls: 0, aiNote: "Health is never decided by the AI" }),
    ),
    node(
      "journey",
      latest([lastRunOf("journey"), ...own("journey")]),
      inRun("journey") && llm?.drafts === "template",
      journeyWaiting ? `${journeyWaiting} waiting · ${[planChanges && plural(planChanges, "plan change"), journeyNotes && plural(journeyNotes, "1:1", "1:1s")].filter(Boolean).join(" + ")}` : "Nothing waiting",
      journeyWaiting,
      detail("journey", { ...(inRun("journey") ? { lookedAt, found: stepsOf("journey"), added: added("journey") } : noRun), mode: llm ? (DRAFTS_MODE[llm.drafts] ?? "—") : "—", aiCalls: run ? draftCalls : null, aiNote: draftCalls ? "One wording call shared with Follow-up" : null }),
    ),
    node(
      "nudge",
      latest([lastRunOf("nudge"), ...own("nudge")]),
      llm?.drafts === "template",
      nudgeWaiting ? `${plural(nudgeWaiting, "draft")} waiting` : "No drafts waiting",
      nudgeWaiting,
      detail("nudge", { ...(inRun("nudge") ? { lookedAt, found: [...stepsOf("nudge"), ...stepsOf("coordinator").filter((t) => !/^(Looked at|Left |Nothing new)/.test(t))], added: added("nudge") } : noRun), mode: llm ? (DRAFTS_MODE[llm.drafts] ?? "—") : "—", aiCalls: run ? draftCalls : null, aiNote: draftCalls ? "One wording call shared with Journey" : null }),
    ),
    node(
      "insight",
      latest([lastRunOf("insight"), ...own("insight")]),
      llm?.insight === "rules",
      report ? plural(report.themes.length, "feedback theme") : null,
      0,
      detail("insight", { ...(inRun("insight") ? { lookedAt: "Every piece of feedback and every survey", found: stepsOf("insight"), added: "Updated the feedback themes HR sees" } : noRun), mode: llm ? (INSIGHT_MODE[llm.insight] ?? "—") : "—", aiCalls: run ? runCalls.filter((c) => c.feature === "insight").length : null, aiNote: null }),
    ),
    node(
      "triage",
      latest([...own("triage"), helpdeskCalls[0]?.at]),
      helpdeskCalls[0] ? helpdeskCalls[0].outcome === "fallback" || helpdeskCalls[0].outcome === "error" : false,
      `${plural(helpdeskToday, "question")} sorted by AI today`,
      0,
      detail("triage", {
        lookedAt: `Each anonymous question and Joiner Circle post, as soon as it's sent (Circle so far: ${plural(circleScreened, "post")} screened, ${circleFlagged} flagged)`,
        found: stepsOf("triage"),
        added: null,
        mode: helpdeskCalls[0] ? (helpdeskCalls[0].outcome === "ok" ? "Last question: the AI sorted it (rules first)" : "Last question: rules fallback") : "Rules first; the AI only for what the rules can't decide",
        aiCalls: helpdeskToday,
        aiNote: "today",
      }),
      true,
    ),
  ];

  const coreDetail: NodeDetail = {
    does: DOES.core,
    href: nodeHref("core", me),
    cta: CTA.core,
    lookedAt: run ? lookedAt : null,
    found: run ? stepsOf("coordinator").filter((t) => !t.startsWith("Looked at")) : [],
    added: run ? `${plural(open.filter((n) => n.run_id === run.run_id && n.created_at >= run.start.created_at).length, "new suggestion")} in total` : null,
    mode: run ? { ai: "Used the AI for wording", fallback: "Rules fallback (AI unavailable)", rules: "Rules only — nothing needed wording" }[runMode(run)] : "—",
    aiCalls: run ? runCalls.length : null,
    aiNote: null,
  };

  const mode = run ? runMode(run) : null;
  const coordinator: TeamCard = {
    key: "core",
    label: "Coordinator",
    role: "Runs the team and its guardrails",
    lastAt: run ? (run.end?.created_at ?? run.start.created_at) : null,
    status: !run ? "idle" : mode === "fallback" ? "fallback" : "ran",
    value: run ? `${plural(q.total, "suggestion")} waiting for a person (${q.urgent} urgent)` : null,
    waiting: 0, // the agents own the suggestions; the Coordinator only collects them (no double counting)
    urgent: run ? q.urgent : 0,
    alert: !!run && q.urgent > 0,
    hero: run ? q.total : null,
    unit: "waiting for a person",
    breakdown: run ? `${q.urgent} urgent · ${q.canWait} can wait` : null,
    detail: coreDetail,
  };

  const s = summariseCalls(calls, day);
  return {
    team: [coordinator, ...agents],
    core: { state, label, detail: coreDetail },
    run: run ? { run, at: run.end?.created_at ?? run.start.created_at, steps: steps.map((x) => x.text), mode: runMode(run), running: run.running } : null,
    waiting: { urgent: q.urgent, canWait: q.canWait, total: q.total, byAgent },
    calls: { count: s.calls, setup: s.setupCalls, cacheHits: s.cacheHits, p50: s.p50, fallbacks: s.fallbacks, rejects: s.rejects, spark: hourlySpark(calls, nowMs), day },
    agents,
  };
}

/** The queue filter each node leads to (for the test: node counts = filtered queue counts). */
export const NODE_FILTER = { journey: "plan-change", nudge: "messages" } as const satisfies Partial<Record<NodeKey, keyof typeof QUEUE_FILTERS>>;

/** The guardrails, as enforced in code (path = where; shown as a link to the source). */
export const GUARDRAILS: { text: string; path: string | null }[] = [
  { text: "Agents never send anything on their own — every message and plan change waits for a person's approval.", path: "src/lib/server/approvals.ts" },
  { text: "At most 20 board messages per agent run.", path: "src/lib/agents/coordinator.ts" },
  { text: "POSH / harassment questions go straight to the Internal Committee — the rules catch them before any AI sees them.", path: "src/lib/triage.ts" },
  { text: "Emails, phone numbers and ID numbers are masked in the AI logs; anonymous questions carry no person id.", path: "src/lib/aiAudit.ts" },
  { text: "People win conflicts: if someone else decided first, the later change is refused (409) and nothing is written.", path: "src/lib/server/approvals.ts" },
  { text: "Rules decide every number (progress, health, overdue); the AI only words, summarises and drafts.", path: "src/lib/rules.ts" },
];

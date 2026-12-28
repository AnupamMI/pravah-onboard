// What each person sees of the agent team. Pure (used by the board, the queue and the header badge; tested).
// HR sees everything. A manager sees only runs/lines/proposals about their own joiners.
import { computeHealth } from "../health";
import type { AgentMessage, Employee, Nudge, Snapshot } from "../types";
import type { InsightReport, Trigger } from "./types";

export interface MsgContent {
  type: "run_start" | "line" | "insight_report" | "run_end";
  text?: string;
  seq: number;
  joiner_ids?: string[];
  audience?: "hr";
  trigger?: Trigger;
  detail?: string | null;
  duration_ms?: number;
  created?: number;
  updated?: number;
  closed?: number;
  open?: number;
  limited?: boolean;
  limit?: boolean;
  llm?: { drafts: string; insight: string };
  llm_drafts?: number;
  report?: InsightReport;
}

export const content = (m: AgentMessage) => m.content as unknown as MsgContent;

export function scopeIds(snap: Snapshot, me: Employee): Set<string> {
  const joiners = snap.employees.filter((e) => e.role === "joiner");
  if (me.role === "hr") return new Set(joiners.map((j) => j.id));
  if (me.role === "manager") return new Set(joiners.filter((j) => j.manager_id === me.id).map((j) => j.id));
  return new Set();
}

export function canSee(m: AgentMessage, me: Employee, ids: Set<string>): boolean {
  const c = content(m);
  if (me.role === "hr") return true;
  if (c.audience === "hr") return false;
  if (!c.joiner_ids) return true;
  return c.joiner_ids.some((id) => ids.has(id));
}

export interface RunView {
  run_id: string;
  start: AgentMessage;
  end: AgentMessage | null;
  lines: AgentMessage[];
  trigger: Trigger;
  detail: string | null;
  running: boolean;
  /** Proposals from this run the viewer can see (created or refreshed). */
  proposals: number;
}

export function runsFor(snap: Snapshot, me: Employee): RunView[] {
  const ids = scopeIds(snap, me);
  const byRun = new Map<string, AgentMessage[]>();
  for (const m of snap.agent_messages) byRun.set(m.run_id, [...(byRun.get(m.run_id) ?? []), m]);
  const runs: RunView[] = [];
  for (const [run_id, msgs] of byRun) {
    const start = msgs.find((m) => content(m).type === "run_start");
    if (!start || !canSee(start, me, ids)) continue;
    const end = msgs.find((m) => content(m).type === "run_end") ?? null;
    const lines = msgs.filter((m) => canSee(m, me, ids)).sort((a, b) => content(a).seq - content(b).seq);
    runs.push({
      run_id,
      start,
      end,
      lines,
      trigger: content(start).trigger ?? "manual",
      detail: content(start).detail ?? null,
      running: !end,
      proposals: snap.nudges.filter((n) => n.run_id === run_id && ids.has(n.employee_id) && !n.decided_by?.startsWith("agent:")).length,
    });
  }
  return runs.sort((a, b) => b.start.created_at.localeCompare(a.start.created_at));
}

export function latestInsight(snap: Snapshot): InsightReport | null {
  const m = snap.agent_messages.filter((x) => content(x).type === "insight_report").sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return m ? (content(m).report ?? null) : null;
}

/** Urgency bucket: escalations, then pre-joining (someone arrives in ≤ 3 days), plan changes, other reminders. */
const bucket = (n: Nudge) => (n.kind === "escalation" ? 0 : n.reason.startsWith("prejoin:") ? 1 : n.kind === "plan_change" ? 2 : 3);

/** Open proposals this viewer decides: about their joiners, plus (HR only) the Analyst's "for future joiners" ones. */
export const inQueueScope = (n: Nudge, me: Employee, ids: Set<string>) => ids.has(n.employee_id) || (me.role === "hr" && n.kind === "learning");

/** Open proposals the viewer may decide: by urgency bucket, then worst health first, then the biggest signal. */
export function queueFor(snap: Snapshot, me: Employee): Nudge[] {
  const ids = scopeIds(snap, me);
  const health = new Map(
    [...ids].map((id) => {
      const j = snap.employees.find((e) => e.id === id)!;
      return [id, computeHealth(j, snap.tasks.filter((t) => t.employee_id === id), snap.feedback, snap.today, snap.quiz_attempts, snap.pulses).score];
    }),
  );
  const biggest = (n: Nudge) => Math.max(0, ...(n.signals?.items ?? []).map((s) => s.value));
  return snap.nudges
    .filter((n) => n.status === "proposed" && inQueueScope(n, me, ids))
    .sort((a, b) => bucket(a) - bucket(b) || (health.get(a.employee_id) ?? 100) - (health.get(b.employee_id) ?? 100) || biggest(b) - biggest(a));
}

/** Proposals a person decided (not ones the Coordinator closed), newest first. */
export function decidedFor(snap: Snapshot, me: Employee): Nudge[] {
  const ids = scopeIds(snap, me);
  return snap.nudges
    .filter((n) => n.status !== "proposed" && inQueueScope(n, me, ids) && n.decided_by && !n.decided_by.startsWith("agent:"))
    .sort((a, b) => (b.decided_at ?? "").localeCompare(a.decided_at ?? ""));
}

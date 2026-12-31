// Coordinator (pure part): decides which agents run for which joiners, collects their proposals, classifies them
// against what's already in the queue (idempotency), and writes the board lines. The server part
// (src/lib/server/agents.ts) persists the result, calls the LLM for wording and enforces the message cap.
import { AGENT_RULES, daysLate, proposalKey, type AtRiskArm, type Candidate } from "../agentRules";
import { chooseStrategy, decisionsFor, FIRM_LINE, type Choice, type DecisionId, type DecisionStats } from "../learning";
import { diffDays } from "../dates";
import { exitOf, type ExitSurveyRow } from "../exits";
import type { Employee, Nudge, Snapshot } from "../types";
import { exitCandidates, exitLine, learningCandidates } from "./exit";
import { arrivalCandidates, type ArrivalInput } from "./arrival";
import { journeyProposals } from "./journey";
import { nudgeProposals } from "./nudge";
import { computeBands, riskLines } from "./risk";
import type { BandInfo, Line, Planned } from "./types";

export interface PlanInput {
  /** Limit the run to these joiners (a manager's run, a survey, a plan change). Default: everyone. */
  joinerIds?: string[];
  previousBands?: Record<string, BandInfo> | null;
  /** Anonymous exit surveys (server only). Full runs give them to the Analyst for "what we can fix" suggestions. */
  exitSurveys?: ExitSurveyRow[];
  /** Pre-joining relocation answers and SIMULATED check-ins (server only — times never reach a browser). */
  arrival?: ArrivalInput;
  /** Outcome learning stats (history + live rewards). Given → the agents choose strategies by Thompson sampling and
   *  record why; not given → today's defaults, nothing recorded. */
  strategies?: Record<DecisionId, DecisionStats>;
}

/** The situation a strategy is chosen for: one per proposal key (so a re-run makes the same choice). */
export const choiceKey = (c: Pick<Candidate, "kind" | "employee_id" | "reason" | "recipient_id">) => `${c.kind}|${c.employee_id}|${c.reason}|${c.recipient_id}`;

export interface RunPlan {
  joiners: Employee[];
  bands: Record<string, BandInfo>;
  planned: Planned[];
  /** Open proposals in scope whose condition no longer holds (e.g. the task got done). */
  stale: Nudge[];
  lines: { risk: Line[]; journey: Line[]; nudge: Line[] };
  /** New or changed Analyst suggestions from exit surveys (for the Analyst's board line). */
  learning: number;
}

const first = (e: Employee) => e.name.split(" ")[0];
/**
 * JSON with object keys sorted at every level (undefined members dropped, as JSON does), so the same value gives the
 * same text whatever the key order: Postgres jsonb stores keys in its own order, the planner builds them in another.
 */
export function canonicalJson(value: unknown): string {
  const norm = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : norm(x)));
    if (v && typeof v === "object") {
      return Object.fromEntries(
        Object.keys(v as Record<string, unknown>)
          .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
          .sort()
          .map((k) => [k, norm((v as Record<string, unknown>)[k])]),
      );
    }
    return v;
  };
  return JSON.stringify(norm(value));
}

/** A proposal's details, compared key-order-independently on both sides (planned vs stored). */
const fingerprint = (c: Pick<Candidate, "summary" | "signals" | "proposed_changes">) => canonicalJson([c.summary, c.signals, c.proposed_changes ?? null]);

export function classify(snap: Snapshot, candidates: Candidate[]): Planned[] {
  const open = new Map(snap.nudges.filter((n) => n.status === "proposed").map((n) => [proposalKey(n), n]));
  const recentlyDecided = new Set(
    snap.nudges
      .filter((n) => n.status !== "proposed" && n.decided_on && diffDays(n.decided_on, snap.today) < AGENT_RULES.REPROPOSE_COOLDOWN_DAYS)
      .map((n) => proposalKey(n)),
  );
  const seen = new Set<string>();
  return candidates.flatMap((c): Planned[] => {
    const key = proposalKey(c);
    if (seen.has(key)) return [];
    seen.add(key);
    const existing = open.get(key);
    if (existing) {
      const same = fingerprint(c) === fingerprint({ summary: existing.summary, signals: existing.signals?.items ?? [], proposed_changes: existing.proposed_changes });
      return [{ ...c, key, state: same ? "unchanged" : "changed", existing_id: existing.id }];
    }
    if (recentlyDecided.has(key)) return [{ ...c, key, state: "suppressed" }];
    return [{ ...c, key, state: "new" }];
  });
}

export function planRun(snap: Snapshot, input: PlanInput = {}): RunPlan {
  const everyone = snap.employees.filter((e) => e.role === "joiner" && (!input.joinerIds || input.joinerIds.includes(e.id)));
  const scope = new Set(everyone.map((j) => j.id));
  // Exit flow: people leaving or not joining get exit follow-ups only — no health score, no reminders, no plan changes
  // (and never an "attrition risk"). Their earlier open proposals close as stale.
  const exited = everyone.filter((j) => exitOf(snap, j.id));
  const inScope = everyone.filter((j) => !exitOf(snap, j.id));

  // Risk agent first — everything after is ordered worst health first, so if the message cap bites,
  // the joiners who need help most are still on the board.
  const bands = computeBands(snap, inScope);
  const joiners = [...inScope].sort((a, b) => bands[a.id].score - bands[b.id].score);
  const risk = riskLines(joiners, bands, input.previousBands ?? null);

  // Journey + Nudge agents → proposals, classified against the queue
  const exitProps = exited.flatMap((j) => exitCandidates(snap, j, exitOf(snap, j.id)!));
  const learning = !input.joinerIds && input.exitSurveys ? learningCandidates(snap, input.exitSurveys) : [];
  const arrival = arrivalCandidates(snap, joiners, input.arrival);
  // Outcome learning: the at-risk intervention is chosen before the plan change is built; reminders get a send time
  // and a tone (the firm tone adds one line). Each choice is kept on the proposal, to be recorded when it's written.
  const stats = input.strategies;
  const atRisk = (j: Employee): AtRiskArm => (stats ? (chooseStrategy("at_risk", choiceKey({ kind: "plan_change", employee_id: j.id, reason: "adaptive_journey", recipient_id: j.id }), stats).arm as AtRiskArm) : "buddy_checkin");
  const candidates = [...journeyProposals(snap, joiners, atRisk), ...nudgeProposals(snap, joiners), ...arrival, ...exitProps, ...learning].map((c) => {
    if (!stats) return c;
    const strategy: Choice[] = decisionsFor(c).map((d) => chooseStrategy(d, choiceKey(c), stats));
    if (!strategy.length) return c;
    const firm = strategy.some((x) => x.decision === "reminder_tone" && x.arm === "firm");
    return { ...c, template: firm ? c.template + FIRM_LINE : c.template, strategy };
  });
  const planned = classify(snap, candidates);
  const keys = new Set(planned.map((p) => p.key));
  const stale = snap.nudges.filter((n) => n.status === "proposed" && scope.has(n.employee_id) && !keys.has(proposalKey(n)));

  const journey: Line[] = planned
    .filter((p) => p.agent === "journey" && (p.state === "new" || p.state === "changed"))
    .map((p) => ({ from: "journey", to: "coordinator", text: `${p.reason === "expectations_gap" ? (p.boardLine ?? p.summary) : p.summary}.`, joiner_ids: [p.employee_id] }));

  const nudge: Line[] = [];
  for (const j of joiners) {
    const mine = planned.filter((p) => p.agent === "nudge" && p.employee_id === j.id && (p.state === "new" || p.state === "changed"));
    if (!mine.length) continue;
    const reminders = mine.filter((p) => p.kind === "reminder" && p.reason.startsWith("overdue:"));
    const escalation = mine.find((p) => p.kind === "escalation");
    const others = mine.filter((p) => p.kind === "reminder" && !p.reason.startsWith("overdue:"));
    // Headline: the most-late compliance item if there is one (that's what matters most), else the most-late task.
    const worst = (escalation?.signals ?? reminders.flatMap((p) => p.signals)).slice().sort((a, b) => b.value - a.value)[0];
    const parts: string[] = [];
    if (reminders.length) {
      const names = reminders.map((p) => (p.recipient_id === j.id ? first(j) : p.recipient_name.split(" ")[0]));
      parts.push(`drafting reminder${reminders.length > 1 ? "s" : ""} to ${names.join(", ")}`);
    }
    if (escalation) parts.push(`escalation to ${escalation.recipient_name.split(" ")[0]} (${escalation.signals.length} compliance item${escalation.signals.length > 1 ? "s" : ""} > ${AGENT_RULES.ESCALATION_DAYS} days)`);
    if (parts.length) nudge.push({ from: "nudge", to: "coordinator", text: `${worst ? `${worst.label} for ${first(j)} is ${daysLate(worst.value)}` : first(j)} — ${parts.join("; ")}.`, joiner_ids: [j.id] });
    for (const o of others) nudge.push({ from: "nudge", to: "coordinator", text: `${o.boardLine ?? o.summary}.`, joiner_ids: [j.id] });
  }
  for (const j of exited) {
    const l = exitLine(j, exitOf(snap, j.id)!, planned.filter((p) => p.employee_id === j.id), snap.today);
    if (l) nudge.push(l);
  }
  const unchanged = planned.filter((p) => p.state === "unchanged");
  const suppressed = planned.filter((p) => p.state === "suppressed");
  if (unchanged.length) nudge.push({ from: "coordinator", to: "queue", text: `${unchanged.length} proposal${unchanged.length > 1 ? "s are" : " is"} already waiting for approval — nothing new to add.`, joiner_ids: [...new Set(unchanged.map((p) => p.employee_id))] });
  if (suppressed.length) nudge.push({ from: "coordinator", to: "queue", text: `${suppressed.length} proposal${suppressed.length > 1 ? "s" : ""} skipped — decided by a person in the last ${AGENT_RULES.REPROPOSE_COOLDOWN_DAYS} days.`, joiner_ids: [...new Set(suppressed.map((p) => p.employee_id))] });
  if (stale.length) nudge.push({ from: "coordinator", to: "queue", text: `Closing ${stale.length} proposal${stale.length > 1 ? "s" : ""} that no longer appl${stale.length > 1 ? "y" : "ies"} (the work got done).`, joiner_ids: [...new Set(stale.map((n) => n.employee_id))] });

  const learningFresh = planned.filter((p) => p.agent === "insight" && (p.state === "new" || p.state === "changed")).length;
  return { joiners, bands, planned, stale, lines: { risk, journey, nudge }, learning: learningFresh };
}

/** Message cap: start + lines + end ≤ MAX. If lines overflow, keep what fits and add one "limit reached" line. */
export function capLines(lines: Line[], max: number = AGENT_RULES.MAX_MESSAGES, reserved = 0): { kept: Line[]; limited: boolean } {
  const room = max - 2 - reserved; // run_start and run_end (and e.g. the Insight line) always fit
  if (lines.length <= room) return { kept: lines, limited: false };
  const dropped = lines.length - (room - 1);
  return {
    kept: [...lines.slice(0, room - 1), { from: "coordinator", to: "all", text: `Message limit reached (${max} per run) — ${dropped} more line${dropped > 1 ? "s" : ""} not shown; their proposals are still in the queue.` }],
    limited: true,
  };
}

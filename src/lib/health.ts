// Health score 0–100: an EARLY-WARNING INDICATOR, not a performance judgement.
// Pure rules, every point explained. The LLM may describe these signals but never changes the number.
import { diffDays, journeyDay } from "./dates";
import { daysOverdue, expectedProgress, overdueTasks, progress, RULES } from "./rules";
import { alignment, EXPECT } from "./expectations";
import { lowPulseStreak, noHelpStreak, PULSE } from "./pulse";
import type { Employee, Feedback, Pulse, QuizAttemptSummary, Task } from "./types";
import { checkName, fastPasses, VERIFY } from "./verification";

export const HEALTH = {
  /** Behind schedule: points per percentage point below expected, after a grace margin. */
  BEHIND_GRACE_PCT: 5,
  BEHIND_POINTS_PER_PCT: 0.8,
  BEHIND_MAX: 18,
  /** Each overdue mandatory / compliance task: base points + 1 point per MANDATORY_DAYS_PER_POINT (10) days late. */
  MANDATORY_BASE: 3,
  MANDATORY_DAYS_PER_POINT: 10,
  MANDATORY_MAX: 36,
  /** Each other overdue task. */
  OTHER_OVERDUE_POINTS: 3,
  OTHER_OVERDUE_MAX: 12,
  /** Latest survey rating → penalty. */
  SURVEY_PENALTY: { 1: 15, 2: 12, 3: 5, 4: 0, 5: 0 } as Record<number, number>,
  /** Manager note expected by this journey day. */
  MANAGER_FEEDBACK_DUE_DAY: 21,
  MANAGER_FEEDBACK_MISSING: 10,
  /** Milestone due within this many days and not started. */
  MILESTONE_LOOKAHEAD_DAYS: 7,
  MILESTONE_UNPREPARED: 5,
  /** No joiner is shown below this: past it, more points stop adding information and only alarm. */
  FLOOR: 20,
  /** Bands. */
  ON_TRACK_MIN: 75,
  WATCH_MIN: 50,
} as const;

export type Band = "on_track" | "watch" | "needs_support";
export const BAND_LABEL: Record<Band, string> = { on_track: "On track", watch: "Watch", needs_support: "Needs support" };

export interface Signal {
  key: string;
  label: string;
  detail: string;
  points: number; // negative = lowers the score; the floor line is the only positive one
}

interface Flag {
  key: string;
  label: string;
  detail: string;
}

export interface Health {
  score: number;
  band: Band;
  signals: Signal[]; // only signals that cost points, biggest first
  /** Shown to managers and HR next to the score; they never change it (a flag, not a block). */
  flags: Flag[];
}

/** A mandatory item completed without the evidence its activity asks for (e.g. a manager marked POSH done). */
export const selfReportedMandatory = (t: Task) => t.status === "completed" && t.mandatory && t.verify !== "none" && !t.verified_by;

/** Progress as the health score counts it: self-reported mandatory completions earn VERIFY.SELF_REPORTED_MANDATORY_WEIGHT. */
export function evidencedProgress(tasks: Task[]): number {
  if (tasks.length === 0) return 0;
  const earned = tasks.reduce((s, t) => s + (selfReportedMandatory(t) ? VERIFY.SELF_REPORTED_MANDATORY_WEIGHT : t.status === "completed" ? 1 : t.status === "in_progress" || t.status === "awaiting_verification" ? RULES.IN_PROGRESS_CREDIT : 0), 0);
  return Math.round((earned / tasks.length) * 100);
}

export function bandOf(score: number): Band {
  if (score >= HEALTH.ON_TRACK_MIN) return "on_track";
  if (score >= HEALTH.WATCH_MIN) return "watch";
  return "needs_support";
}

export function computeHealth(joiner: Employee, tasks: Task[], feedback: Feedback[], today: string, attempts: QuizAttemptSummary[] = [], pulses: Pulse[] = []): Health {
  const signals: Signal[] = [];
  const day = joiner.joining_date ? journeyDay(joiner.joining_date, today) : 0;

  // 1. Completion vs expected-by-today. Self-reported mandatory items count half here (evidence-based completion).
  const selfReported = tasks.filter(selfReportedMandatory);
  const actual = selfReported.length ? evidencedProgress(tasks) : progress(tasks);
  const expected = expectedProgress(tasks, today);
  const gap = expected - actual;
  if (gap > HEALTH.BEHIND_GRACE_PCT) {
    const pts = Math.min(HEALTH.BEHIND_MAX, Math.round((gap - HEALTH.BEHIND_GRACE_PCT) * HEALTH.BEHIND_POINTS_PER_PCT));
    const half = selfReported.length ? ` (${selfReported.length} self-reported mandatory item${selfReported.length > 1 ? "s count" : " counts"} half)` : "";
    if (pts > 0) signals.push({ key: "behind", label: "Behind schedule", detail: `${actual}% done vs ${expected}% expected by today${half}`, points: -pts });
  }

  // 2. Overdue mandatory / compliance tasks, weighted by days overdue
  const overdue = overdueTasks(tasks, today);
  const critical = overdue.filter((t) => t.mandatory || t.tags.includes("compliance"));
  if (critical.length) {
    const raw = critical.reduce((s, t) => s + HEALTH.MANDATORY_BASE + Math.floor(daysOverdue(t, today) / HEALTH.MANDATORY_DAYS_PER_POINT), 0);
    const worst = critical.reduce((a, b) => (daysOverdue(a, today) >= daysOverdue(b, today) ? a : b));
    signals.push({
      key: "mandatory_overdue",
      label: "Mandatory / compliance overdue",
      detail: `${critical.length} task${critical.length > 1 ? "s" : ""}, worst: ${worst.title} (${daysOverdue(worst, today)}d late)`,
      points: -Math.min(HEALTH.MANDATORY_MAX, raw),
    });
  }

  // 3. Other overdue tasks
  const other = overdue.length - critical.length;
  if (other > 0) {
    signals.push({ key: "other_overdue", label: "Other overdue tasks", detail: `${other} task${other > 1 ? "s" : ""} past due`, points: -Math.min(HEALTH.OTHER_OVERDUE_MAX, other * HEALTH.OTHER_OVERDUE_POINTS) });
  }

  // 4. Latest survey rating
  const survey = feedback
    .filter((f) => f.employee_id === joiner.id && (f.kind === "day30_survey" || f.kind === "day90_survey") && f.rating !== null)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  if (survey && HEALTH.SURVEY_PENALTY[survey.rating!] > 0) {
    signals.push({ key: "survey", label: "Low survey rating", detail: `${survey.kind === "day30_survey" ? "Day-30" : "Day-90"} survey: ${survey.rating}/5`, points: -HEALTH.SURVEY_PENALTY[survey.rating!] });
  }

  // 5. Manager feedback missing past due
  const hasManagerNote = feedback.some((f) => f.employee_id === joiner.id && f.kind === "manager_note");
  if (day >= HEALTH.MANAGER_FEEDBACK_DUE_DAY && !hasManagerNote) {
    signals.push({ key: "manager_feedback", label: "Manager feedback missing", detail: `Expected by Day ${HEALTH.MANAGER_FEEDBACK_DUE_DAY}, now Day ${day}`, points: -HEALTH.MANAGER_FEEDBACK_MISSING });
  }

  // 6. Upcoming milestone without prep
  const milestone = tasks.find((t) => t.tags.includes("milestone") && t.status === "not_started" && diffDays(today, t.due_date) >= 0 && diffDays(today, t.due_date) <= HEALTH.MILESTONE_LOOKAHEAD_DAYS);
  if (milestone) {
    signals.push({ key: "milestone", label: "Milestone without prep", detail: `${milestone.title.split(",")[0]} in ${diffDays(today, milestone.due_date)}d, not started`, points: -HEALTH.MILESTONE_UNPREPARED });
  }

  // 7. Expectation check: the rules say "gap" between what the joiner expects and the manager's success measures.
  const align = alignment(feedback, joiner.id);
  if (align?.status === "gap") {
    const d = align.differences[0];
    signals.push({ key: "expectations", label: "Role expectations gap", detail: `${align.why[align.why.length - 1]}${d?.measures ? ` — success measures: “${d.measures.slice(0, 60)}${d.measures.length > 60 ? "…" : ""}”` : ""}`, points: -EXPECT.GAP_POINTS });
  }

  // 8. Belonging: "Not really" to "did you have someone you could ask for help?" two weeks running.
  const noHelp = noHelpStreak(pulses, joiner.id, today);
  if (noHelp) {
    signals.push({ key: "belonging", label: "No one to ask for help", detail: `“Not really” in the weekly pulse ${noHelp.length} weeks running`, points: -PULSE.BELONGING_POINTS });
  }

  // 9. Weekly pulse low two weeks running → at most Watch (enough points to leave On track, at least PULSE.MIN_POINTS).
  const low = lowPulseStreak(pulses, joiner.id, today);
  if (low) {
    const before = 100 + signals.reduce((s, x) => s + x.points, 0);
    const pts = Math.max(PULSE.MIN_POINTS, before - (HEALTH.ON_TRACK_MIN - 1));
    signals.push({ key: "pulse", label: "Low weekly pulse", detail: `${low.map((p) => `${p.score}/5`).join(", ")} in the last ${low.length} weeks — at most Watch`, points: -pts });
  }

  signals.sort((a, b) => a.points - b.points);
  const raw = 100 + signals.reduce((s, x) => s + x.points, 0);
  if (raw < HEALTH.FLOOR) {
    // Shown as its own line so "Why?" still sums exactly to 100 − score.
    signals.push({ key: "floor", label: "Score floor", detail: `Signals add up to ${100 - raw} points; scores never go below ${HEALTH.FLOOR}`, points: HEALTH.FLOOR - raw });
  }
  const score = Math.min(100, Math.max(HEALTH.FLOOR, raw));

  // Flags: worth a look, never points.
  const flags: Flag[] = [];
  for (const a of fastPasses(attempts, joiner.id)) {
    const t = tasks.find((x) => x.id === a.task_id);
    flags.push({ key: `fast_${a.id}`, label: `Quiz passed unusually fast (<${VERIFY.FAST_PASS_SECONDS} s)`, detail: `${t ? checkName(t.title) : "Knowledge check"}: ${a.score}/${a.total} in ${a.duration_s} s` });
  }
  if (selfReported.length) {
    flags.push({ key: "self_reported", label: "Self-reported mandatory item", detail: `${selfReported.map((t) => t.title).join(", ")} — marked done without the evidence step` });
  }
  return { score, band: bandOf(score), signals, flags };
}

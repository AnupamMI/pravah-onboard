// Exit flow — joiners who don't join, or leave during their first 90 days. Pure rules: who may raise it, which tasks
// close ("Not needed"), which exit tasks are added, how a withdrawal restores the plan exactly, the anonymous exit
// survey, the early-exits numbers HR sees (with an anonymity threshold) and the Analyst's "what we can fix" themes.
//
// What this never does: predict who will leave, score anyone's "attrition risk", or blame a person. Exits are facts a
// person recorded; the learning loop is about the onboarding process, aggregated over exits, addressed to HR.
import { addDays, diffDays, journeyDay } from "./dates";
import { checkpointState } from "./checkins";
import { alignment } from "./expectations";
import { isOverdue } from "./rules";
import type { Answers, Employee, ExitKind, ExitReason, ExitRecord, Feedback, Pulse, Snapshot, Task, TaskStatus } from "./types";

export const EXIT = {
  /** Department-level (and overall) exit reasons are shown only with at least this many exits. */
  MIN_GROUP: 3,
  /** "Leaving": the last working day is at most this many days ahead. */
  MAX_NOTICE_DAYS: 90,
  NOTE_MAX: 300,
  SURVEY_TEXT_MAX: 500,
} as const;

export const EXIT_REASON_LABEL: Record<ExitReason, string> = {
  offer_elsewhere: "Offer elsewhere",
  personal: "Personal",
  relocation: "Relocation",
  compensation: "Compensation",
  other: "Other",
};
export const EXIT_REASONS = Object.keys(EXIT_REASON_LABEL) as ExitReason[];
export const EXIT_KIND_LABEL: Record<ExitKind, string> = { not_joining: "Not joining", leaving: "Leaving" };
export const CLOSED_LABEL: Record<ExitKind, string> = { not_joining: "Not needed — not joining", leaving: "Not needed — leaving" };
export const NOT_ENOUGH = "Not enough to show";

export type ExitState = "not_joining" | "leaving" | "left";
export const EXIT_STATE_LABEL: Record<ExitState, string> = { not_joining: "Not joining", leaving: "Leaving", left: "Left" };

/** Exits as they were on `today`: raised by then, and not withdrawn by then. */
export function exitsAsOf(rows: ExitRecord[], today: string): ExitRecord[] {
  return rows
    .filter((x) => String(x.raised_on).slice(0, 10) <= today)
    .filter((x) => x.status === "active" || (x.withdrawn_on && String(x.withdrawn_on).slice(0, 10) > today))
    .map((x) => ({ ...x, status: "active" as const, raised_on: String(x.raised_on).slice(0, 10), last_day: x.last_day ? String(x.last_day).slice(0, 10) : null }));
}

/** Leaving → Left after the last working day (derived, so moving the clock back brings "Leaving" back). */
export function exitState(x: Pick<ExitRecord, "kind" | "last_day">, today: string): ExitState {
  if (x.kind === "not_joining") return "not_joining";
  return x.last_day && today > x.last_day ? "left" : "leaving";
}

export const exitOf = (snap: Pick<Snapshot, "exits">, employeeId: string): ExitRecord | null => (snap.exits ?? []).find((x) => x.employee_id === employeeId) ?? null;
export const exitedIds = (snap: Pick<Snapshot, "exits">): Set<string> => new Set((snap.exits ?? []).map((x) => x.employee_id));

/** HR, or the joiner's own manager. */
export function canRaiseExit(actor: Employee, joiner: Employee): boolean {
  return joiner.role === "joiner" && (actor.role === "hr" || (actor.role === "manager" && joiner.manager_id === actor.id));
}

/** Why this exit can't be recorded (null = it can). */
export function exitProblem(kind: ExitKind, joiner: Employee, today: string, lastDay: string | null): string | null {
  if (!joiner.joining_date) return "This person has no joining date";
  const day = journeyDay(joiner.joining_date, today);
  if (kind === "not_joining") return day >= 1 ? `${joiner.name.split(" ")[0]} has already joined — use “Leaving”` : null;
  if (day < 1) return `${joiner.name.split(" ")[0]} hasn't joined yet — use “Not joining”`;
  if (!lastDay) return "Pick the last working day";
  if (lastDay < today) return "The last working day can't be in the past";
  if (diffDays(today, lastDay) > EXIT.MAX_NOTICE_DAYS) return `The last working day must be within ${EXIT.MAX_NOTICE_DAYS} days`;
  return null;
}

// ------------------------------------------------------------------ the plan: close, add, restore

/** Onboarding work an exit closes: everything still open. Completed work stays as history (read-only). */
export const closable = (t: Task) => t.origin !== "exit" && t.status !== "completed" && t.status !== "not_needed";

/** Patches that close the open onboarding tasks; the status before goes into exit_prev (undo restores exactly that). */
export function closePatches(tasks: Task[], kind: ExitKind, today: string, actorId: string) {
  return tasks.filter(closable).map((t) => ({
    id: t.id,
    expected: t.status,
    patch: { status: "not_needed" as TaskStatus, closed_reason: kind, closed_on: today, exit_prev: { status: t.status, updated_by: t.updated_by ?? null }, updated_by: actorId },
  }));
}

/** Withdrawal: closed tasks back to their exact status; the exit tasks go. */
export function restorePlan(tasks: Task[]) {
  return {
    updates: tasks
      .filter((t) => t.status === "not_needed" && t.exit_prev)
      .map((t) => ({ id: t.id, expected: "not_needed" as TaskStatus, patch: { status: t.exit_prev!.status, closed_reason: null, closed_on: null, exit_prev: null, updated_by: t.exit_prev!.updated_by ?? null } })),
    deletes: tasks.filter((t) => t.origin === "exit").map((t) => t.id),
  };
}

/** The exit plan, dated relative to the last working day (never before today). */
export const EXIT_PLAN: { key: string; title: string; owner: "joiner" | "manager" | "hr" | "it"; from: number; to: number; mandatory: boolean; simulated?: boolean }[] = [
  { key: "exit_handover", title: "Write a handover note", owner: "manager", from: -10, to: -2, mandatory: true },
  { key: "exit_laptop", title: "Return laptop & ID card", owner: "joiner", from: -3, to: 0, mandatory: true },
  { key: "exit_access", title: "Revoke system access (SIMULATED)", owner: "it", from: 0, to: 0, mandatory: true, simulated: true },
  { key: "exit_letter", title: "Relieving & experience letter", owner: "hr", from: -5, to: 3, mandatory: true },
  { key: "exit_settlement", title: "Final settlement — Finance (SIMULATED)", owner: "hr", from: 0, to: 14, mandatory: true, simulated: true },
  { key: "exit_survey", title: "Optional: anonymous exit survey", owner: "joiner", from: -90, to: 0, mandatory: false },
];
export const EXIT_SURVEY_TASK = "exit_survey";

export function exitPlanTasks(joiner: Employee, lastDay: string, today: string, hrId: string): Task[] {
  const clamp = (d: string) => (d < today ? today : d);
  return EXIT_PLAN.map((p) => {
    const due = clamp(addDays(lastDay, p.to));
    const start = clamp(addDays(lastDay, p.from));
    return {
      id: `${joiner.id}__${p.key}`,
      employee_id: joiner.id,
      activity_id: null,
      title: p.title,
      phase: "post",
      owner_role: p.owner,
      owner_id: p.owner === "joiner" ? joiner.id : p.owner === "manager" ? joiner.manager_id : p.owner === "hr" ? hrId : null,
      mandatory: p.mandatory,
      tags: p.key === EXIT_SURVEY_TASK ? ["exit", "survey"] : ["exit"],
      start_date: start > due ? due : start,
      due_date: due,
      status: "not_started",
      completed_at: null,
      updated_by: null,
      origin: "exit",
      adapted_note: null,
      adapted_on: null,
      adapted_prev: null,
      verify: "none",
      verified_by: null,
      verified_at: null,
      opened_docs: [],
      opened_at: null,
      time_spent_s: 0,
      read_progress: {},
      talk_prompts: null,
      talk_source: null,
      discussed_by: null,
      discussed_at: null,
      closed_reason: null,
      closed_on: today, // the day it was added (time travel hides it before then)
      exit_prev: null,
    } satisfies Task;
  });
}

export const isExitTask = (t: Task) => t.origin === "exit";
/** The onboarding plan only (what progress, overdue and health read). */
export const onboardingOnly = (tasks: Task[]) => tasks.filter((t) => t.origin !== "exit" && t.status !== "not_needed");

/** Joiner's exit checklist: the exit tasks, soonest first, and days to the last working day. */
export function exitChecklist(tasks: Task[], exit: ExitRecord, today: string) {
  const list = tasks.filter(isExitTask).sort((a, b) => a.due_date.localeCompare(b.due_date) || a.title.localeCompare(b.title));
  return {
    tasks: list,
    done: list.filter((t) => t.status === "completed").length,
    daysLeft: exit.last_day ? diffDays(today, exit.last_day) : null,
    late: list.filter((t) => isOverdue(t, today)),
  };
}

// ------------------------------------------------------------------ "4 active · 1 left"

export function headcount(joinerIds: string[], exits: ExitRecord[], today: string) {
  const byId = new Map(exits.map((x) => [x.employee_id, x]));
  let active = 0, leaving = 0, left = 0, notJoining = 0;
  for (const id of joinerIds) {
    const x = byId.get(id);
    if (!x) active++;
    else if (x.kind === "not_joining") notJoining++;
    else if (exitState(x, today) === "left") left++;
    else leaving++;
  }
  return { active, leaving, left, notJoining };
}

/** "4 active · 1 leaving · 1 left · 1 not joining" (zero parts left out). */
export function headcountText(h: ReturnType<typeof headcount>): string {
  return [`${h.active} active`, h.leaving && `${h.leaving} leaving`, h.left && `${h.left} left`, h.notJoining && `${h.notJoining} not joining`].filter(Boolean).join(" · ");
}
export const LEAVERS_NOTE = "Averages and overdue counts include active joiners only — people leaving or not joining are left out.";

// ------------------------------------------------------------------ HR: early exits (first 90 days)

export interface EarlyExits {
  total: number;
  preJoining: number;
  during: number;
  byDepartment: { department: string; count: number; reasons: { reason: ExitReason; label: string; count: number }[] | null }[];
  /** Overall reasons: shown only with at least EXIT.MIN_GROUP exits, like the department rows. */
  reasons: { reason: ExitReason; label: string; count: number }[] | null;
}

const reasonCounts = (rows: ExitRecord[]) =>
  EXIT_REASONS.map((r) => ({ reason: r, label: EXIT_REASON_LABEL[r], count: rows.filter((x) => x.reason === r).length }))
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count);

export function earlyExits(exits: ExitRecord[]): EarlyExits {
  const depts = [...new Set(exits.map((x) => x.department))].sort();
  return {
    total: exits.length,
    preJoining: exits.filter((x) => x.kind === "not_joining").length,
    during: exits.filter((x) => x.kind === "leaving").length,
    byDepartment: depts.map((d) => {
      const rows = exits.filter((x) => x.department === d);
      return { department: d, count: rows.length, reasons: rows.length >= EXIT.MIN_GROUP ? reasonCounts(rows) : null };
    }),
    reasons: exits.length >= EXIT.MIN_GROUP ? reasonCounts(exits) : null,
  };
}

// ------------------------------------------------------------------ anonymous exit survey

export const EXIT_SURVEY_QUESTIONS = [
  { key: "expectations", label: "How well did the role match what you expected?", low: "Not at all", high: "Exactly" },
  { key: "manager", label: "How supported did you feel by your manager?", low: "Not supported", high: "Very supported" },
  { key: "clarity", label: "How clear was your onboarding — what to do, by when, who to ask?", low: "Unclear", high: "Very clear" },
  { key: "belonging", label: "Did you feel you belonged in the team?", low: "Not at all", high: "Very much" },
] as const;
export const EXIT_HELPED = {
  clearer_role: "A clearer picture of the role before joining",
  manager_time: "More time with my manager",
  buddy: "A more available buddy",
  clearer_plan: "A clearer onboarding plan",
  team: "More connection with the team",
  not_onboarding: "Nothing — onboarding wasn't the reason",
} as const;
export type ExitHelped = keyof typeof EXIT_HELPED;
export const EXIT_SURVEY_INTRO = "Anonymous: your answers are stored without your name or employee id, and AI logs never see who wrote them. With very few leavers, HR may still be able to guess — so write only what you're comfortable with.";

/** Keep only the questions asked, typed; throws a message on a missing answer. */
export function cleanExitSurvey(raw: unknown): { answers: Answers; text: string } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const scale = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 5 ? v : null);
  const answers: Answers = Object.fromEntries(EXIT_SURVEY_QUESTIONS.map((q) => [q.key, scale(r[q.key])]));
  if (EXIT_SURVEY_QUESTIONS.some((q) => answers[q.key] === null)) throw new Error("Please answer the four ratings");
  const helped = typeof r.helped === "string" && r.helped in EXIT_HELPED ? r.helped : null;
  if (!helped) throw new Error("Please pick what would have helped");
  answers.helped = helped;
  const text = typeof r.text === "string" ? r.text.trim().slice(0, EXIT.SURVEY_TEXT_MAX) : "";
  return { answers, text };
}

/** The leaver's onboarding signals, computed by rules when the survey is submitted, stored WITHOUT any person id. */
export interface ExitSignals {
  kind: ExitKind;
  missed_checkins: number;
  expectation_gap: boolean;
  low_pulse_weeks: number;
  overdue_at_exit: number;
}

export function exitSignals(joiner: Employee, exit: ExitRecord, tasks: Task[], feedback: Feedback[], pulses: Pulse[], today: string): ExitSignals {
  const mine = tasks.filter((t) => t.employee_id === joiner.id);
  const checkpoints = (["week1_checkin", "day30_survey", "day60_survey"] as const).map((k) => checkpointState(k, joiner, mine.map((t) => (t.status === "not_needed" && t.exit_prev ? { ...t, status: t.exit_prev.status } : t)), feedback, exit.raised_on));
  const overdue = mine.filter((t) => t.status === "not_needed" && t.closed_reason === exit.kind && t.exit_prev && t.exit_prev.status !== "awaiting_verification" && t.due_date < exit.raised_on).length;
  return {
    kind: exit.kind,
    missed_checkins: checkpoints.filter((c) => c.state === "closed" || (c.state === "open" && c.due && c.due < today)).length,
    expectation_gap: alignment(feedback, joiner.id)?.status === "gap",
    low_pulse_weeks: pulses.filter((p) => p.employee_id === joiner.id && p.score <= 2).length,
    overdue_at_exit: overdue,
  };
}

export interface ExitSurveyRow {
  id: string;
  created_on: string;
  answers: Answers;
  text: string;
  signals: ExitSignals;
}

// ------------------------------------------------------------------ Analyst: "What we can fix for future joiners"

export const LEARNING_THEMES = [
  {
    id: "expectation_gap",
    title: "The role didn't match what was expected",
    survey: (a: Answers) => Number(a.expectations) <= 2 || a.helped === "clearer_role",
    text: /expect|not what|different role|job description|jd\b|promised/i,
    signal: (s: ExitSignals) => s.expectation_gap,
    signalText: "an expectation gap was flagged during onboarding",
    fix: "Share a written “first 90 days” brief with the offer, and have the manager confirm success measures before Day 1.",
  },
  {
    id: "manager_support",
    title: "Not enough manager support",
    survey: (a: Answers) => Number(a.manager) <= 2 || a.helped === "manager_time",
    text: /manager|1:1|one-on-one|never met|no time/i,
    signal: (s: ExitSignals) => s.missed_checkins > 0,
    signalText: "check-ins were missed",
    fix: "Make weekly manager 1:1s in the first month a tracked task, with a nudge when one is skipped.",
  },
  {
    id: "onboarding_clarity",
    title: "Onboarding wasn't clear",
    survey: (a: Answers) => Number(a.clarity) <= 2 || a.helped === "clearer_plan",
    text: /unclear|confus|who to ask|lost|no plan|deadline/i,
    signal: (s: ExitSignals) => s.overdue_at_exit >= 2,
    signalText: "several onboarding tasks were overdue",
    fix: "Send a Day-1 checklist with owners and dates, and review overdue items in the Week-1 check-in.",
  },
  {
    id: "belonging",
    title: "Didn't feel part of the team",
    survey: (a: Answers) => Number(a.belonging) <= 2 || a.helped === "team" || a.helped === "buddy",
    text: /alone|lonely|isolat|no one|buddy|team lunch|didn't fit/i,
    signal: (s: ExitSignals) => s.low_pulse_weeks > 0,
    signalText: "weekly pulses were low",
    fix: "Check buddy capacity before Day 1 and schedule a pod or team lunch in Week 1.",
  },
] as const;

export interface LearningTheme {
  id: string;
  title: string;
  fix: string;
  surveys: number;
  /** Of those surveys, how many had the matching onboarding signal (rules). */
  matched: number;
  signalText: string;
}

/** Themes across the exit surveys (rules; free text is matched, never quoted). Most mentioned first. */
export function learningThemes(rows: Pick<ExitSurveyRow, "answers" | "text" | "signals">[]): LearningTheme[] {
  return LEARNING_THEMES.map((t) => {
    const hits = rows.filter((r) => t.survey(r.answers) || t.text.test(r.text ?? ""));
    return { id: t.id, title: t.title, fix: t.fix, surveys: hits.length, matched: hits.filter((r) => t.signal(r.signals)).length, signalText: t.signalText };
  })
    .filter((t) => t.surveys > 0)
    .sort((a, b) => b.surveys - a.surveys || b.matched - a.matched);
}

export const LEARNING_DISCLAIMER = "About the onboarding process, not a person: no one is named, nothing is predicted, and there is no individual risk score.";

export function learningTemplate(t: LearningTheme): string {
  const n = `${t.surveys} exit survey${t.surveys === 1 ? "" : "s"}`;
  const match = t.matched ? ` In ${t.matched === t.surveys ? (t.surveys === 1 ? "that case" : "all of them") : `${t.matched} of them`}, ${t.signalText}.` : "";
  return `${n} point${t.surveys === 1 ? "s" : ""} to “${t.title.toLowerCase()}”.${match} Suggested fix for future joiners: ${t.fix} ${LEARNING_DISCLAIMER}`;
}

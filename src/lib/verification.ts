// Evidence-based completion. RULES decide whether a task is done: a knowledge check passed, a counterpart's
// confirmation, or HR's approval — not a self-reported click. Pure and unit-tested; the server and the UI share it.
//
//   verify      who completes it                                      status flow
//   none        the owner (or manager / HR) marks it done             … → completed (self-reported)
//   quiz        the joiner passes a knowledge check (≥ 70 %)          not_started → in_progress (opens material) → completed
//   quiz_ack    as quiz, ≥ 80 % + an acknowledgement checkbox         same
//   confirm     joiner marks done → the counterpart (task owner) confirms     → awaiting_verification → completed
//   hr_verify   joiner marks done → HR approves                       → awaiting_verification → completed
//   joiner_confirm  the owner (manager) marks done → the joiner confirms   → awaiting_verification → completed (KRA)
import { isBuddyOf, isManagerOf } from "./permissions";
import type { Employee, QuizAttemptSummary, Task, TaskStatus, TemplateActivity, VerifyKind } from "./types";

export const VERIFY = {
  /** Pass marks (percent of questions right). */
  QUIZ_PASS_PCT: 70,
  QUIZ_ACK_PASS_PCT: 80,
  /** Questions per attempt (the brief allows 3–5): 3 recall + 2 HR-approved scenarios, or 5 recall when a module
   *  has no usable scenario set (src/lib/scenarios.ts). */
  QUIZ_QUESTIONS: 5,
  QUIZ_ACK_QUESTIONS: 5,
  RECALL_WITH_SCENARIOS: 3,
  MIN_QUESTIONS: 3,
  /** Questions the LLM writes per document version (attempts draw fresh ones from this pool). */
  POOL_PER_DOC: 8,
  /** A pass faster than this is flagged to managers / HR (a flag, never a block). */
  FAST_PASS_SECONDS: 30,
  /** In the health score, a mandatory item completed without its evidence counts this much. */
  SELF_REPORTED_MANDATORY_WEIGHT: 0.5,
  /** Reading gate: minimum reading time per linked document = words ÷ READ_WPM, clamped to [READ_MIN_S, READ_MAX_S]. */
  READ_WPM: 200,
  READ_MIN_S: 20,
  READ_MAX_S: 300,
  /** Sections a document is split into for "Read 2 of 3 sections". */
  READ_SECTIONS: 3,
  /** Time for the whole knowledge check; the browser auto-submits at 0 (answered questions count). */
  QUIZ_TIME_S: 180, // 3 min: two of the five questions are short scenarios to read
  /** A submission this long after the limit is recorded as an over-time signal (network slack before that). */
  QUIZ_GRACE_S: 15,
} as const;

export const isQuiz = (v: VerifyKind) => v === "quiz" || v === "quiz_ack";
export const needsCounterpart = (v: VerifyKind) => v === "confirm" || v === "hr_verify" || v === "joiner_confirm";

export function passMarkPct(v: VerifyKind): number {
  return v === "quiz_ack" ? VERIFY.QUIZ_ACK_PASS_PCT : VERIFY.QUIZ_PASS_PCT;
}
export function questionCount(v: VerifyKind): number {
  return v === "quiz_ack" ? VERIFY.QUIZ_ACK_QUESTIONS : VERIFY.QUIZ_QUESTIONS;
}
/** Pass = score ≥ pass mark, and for quiz_ack the acknowledgement box is ticked. */
export function quizPassed(score: number, total: number, v: VerifyKind, acknowledged = false): boolean {
  if (total <= 0) return false;
  if (v === "quiz_ack" && !acknowledged) return false;
  return (score / total) * 100 >= passMarkPct(v);
}

/** The documents a task's knowledge check is built from (its activity's linked, approved documents). */
export function materialDocs(task: Pick<Task, "activity_id">, activities: TemplateActivity[], approved?: Set<string>): string[] {
  const a = activities.find((x) => x.id === task.activity_id);
  const ids = (a?.resources ?? []).map((r) => r.doc_id).filter((x): x is string => !!x);
  return [...new Set(ids)].filter((id) => !approved || approved.has(id));
}

export function materialOpened(task: Pick<Task, "opened_docs">, docs: string[]): boolean {
  return docs.length > 0 && docs.every((d) => (task.opened_docs ?? []).includes(d));
}

/** Who confirms a confirm / hr_verify task: the owner (buddy or manager), or HR. */
export function verifierOf(task: Task, people: Employee[]): { id: string | null; role: string; name: string } {
  if (task.verify === "joiner_confirm") {
    const joiner = people.find((p) => p.id === task.employee_id);
    return { id: task.employee_id, role: "joiner", name: joiner?.name ?? "the joiner" };
  }
  if (task.verify === "hr_verify") {
    const hr = people.find((p) => p.role === "hr");
    return { id: hr?.id ?? null, role: "hr", name: hr?.name ?? "HR" };
  }
  const owner = people.find((p) => p.id === task.owner_id);
  return { id: owner?.id ?? null, role: task.owner_role, name: owner?.name ?? task.owner_role };
}

export function canVerify(actor: Employee, task: Task): boolean {
  if (task.verify === "hr_verify") return actor.role === "hr";
  if (task.verify === "confirm") return !!task.owner_id && actor.id === task.owner_id && actor.id !== task.employee_id;
  // The joiner confirms only after the owner has marked it done.
  if (task.verify === "joiner_confirm") return actor.id === task.employee_id && task.status === "awaiting_verification";
  return false;
}

export type Trust = "verified" | "self_reported";
/** Completed tasks only: "verified" when evidence exists (quiz, counterpart, HR, survey, seed), else "self_reported". */
export function trustOf(task: Task): Trust | null {
  if (task.status !== "completed") return null;
  return task.verified_by ? "verified" : "self_reported";
}

export function trustDetail(task: Task, people: Employee[], attempts: QuizAttemptSummary[] = []): string {
  if (task.status !== "completed") return "";
  const base = trustBase(task, people, attempts);
  const d = task.discussed_by ? people.find((x) => x.id === task.discussed_by) : null;
  return d ? `${base} Also discussed in a 1:1 with ${d.name}.` : base;
}

function trustBase(task: Task, people: Employee[], attempts: QuizAttemptSummary[]): string {
  const by = task.verified_by;
  if (!by) return task.verify === "none" ? "Marked done by the owner — this activity has no evidence step." : "Marked done without its evidence step (counts half in the health score if mandatory).";
  if (by === "seed") return "Completed before this demo started (verified in the seed data).";
  if (by === "survey") return "The survey was submitted.";
  if (by === "quiz") {
    const pass = attempts.filter((a) => a.task_id === task.id && a.passed).sort((a, b) => String(b.submitted_at).localeCompare(String(a.submitted_at)))[0];
    return pass ? `Knowledge check passed (${pass.score}/${pass.total}).` : "Knowledge check passed.";
  }
  const p = people.find((x) => x.id === by);
  return p ? `${task.verify === "hr_verify" ? "Approved" : "Confirmed"} by ${p.name}.` : "Verified.";
}

export class VerifyError extends Error {
  constructor(message: string, public status = 409) {
    super(message);
  }
}

export interface StatusResolution {
  status: TaskStatus;
  verified_by: string | null;
  /** The event to log. */
  action: "task.status_changed" | "task.verification_requested" | "task.verified" | "task.verification_rejected";
}

/**
 * What a status request from `actor` actually does, given the task's evidence rule. Throws VerifyError when the
 * request isn't allowed (the permission check — may this person touch the task at all — happens before this).
 */
export function resolveStatusChange(actor: Employee, task: Task, joiner: Employee, requested: TaskStatus, docs: string[]): StatusResolution {
  const isJoiner = actor.id === joiner.id;
  const plain = (status: TaskStatus): StatusResolution => ({ status, verified_by: null, action: "task.status_changed" });
  if (requested === "awaiting_verification") throw new VerifyError("“Awaiting verification” is set by marking the task done", 400);

  if (isQuiz(task.verify)) {
    if (isJoiner) {
      if (requested === "completed") throw new VerifyError("Pass the knowledge check to complete this — it unlocks once you've opened the linked material");
      if (requested === "in_progress" && !materialOpened(task, docs)) throw new VerifyError("Open the linked material first — the task moves to In progress on its own");
      if (requested === "not_started") throw new VerifyError("You've started this: it moved to In progress when you opened the material");
      return plain(requested);
    }
    // Manager / HR override: allowed, but it isn't evidence.
    return plain(requested);
  }

  if (task.verify === "joiner_confirm") {
    if (canVerify(actor, task)) {
      if (requested === "completed") return { status: "completed", verified_by: actor.id, action: "task.verified" };
      return { ...plain(requested), action: "task.verification_rejected" }; // "not yet": back to the owner
    }
    if (isJoiner) throw new VerifyError("Your manager marks this done after your goals conversation; then you confirm it here");
    if (requested === "completed" && actor.id === task.owner_id) return { status: "awaiting_verification", verified_by: null, action: "task.verification_requested" };
    return plain(requested); // owner progress, or a manager / HR override (self-reported)
  }

  if (needsCounterpart(task.verify)) {
    if (canVerify(actor, task)) {
      if (requested === "completed") return { status: "completed", verified_by: actor.id, action: "task.verified" };
      if (task.status === "awaiting_verification") return { ...plain(requested), action: "task.verification_rejected" };
      return plain(requested);
    }
    if (isJoiner) {
      if (requested === "completed") return { status: "awaiting_verification", verified_by: null, action: "task.verification_requested" };
      if (task.owner_role !== "joiner" && task.status !== "awaiting_verification") throw new VerifyError("Mark it done when it has happened; the owner confirms it");
      return plain(requested); // withdraw a request, or progress on a joiner-owned task
    }
    return plain(requested); // manager / HR override: self-reported
  }

  return plain(requested);
}

/** Whether `actor` sees a knowledge-check / verification flag about this joiner (managers and HR, not the joiner). */
export function seesFlags(actor: Employee, joiner: Employee): boolean {
  return actor.role === "hr" || isManagerOf(actor, joiner) || isBuddyOf(actor, joiner);
}

/** Passes faster than VERIFY.FAST_PASS_SECONDS. */
export function fastPasses(attempts: QuizAttemptSummary[], joinerId: string): QuizAttemptSummary[] {
  return attempts.filter((a) => a.employee_id === joinerId && a.passed && a.duration_s !== null && a.duration_s < VERIFY.FAST_PASS_SECONDS);
}

/** "POSH & PII Training" → "POSH & PII knowledge check". */
export function checkName(title: string): string {
  return `${title.replace(/^Job-Specific /, "").replace(/ Training.*$| Practice$/i, "").replace(/:.*$/, "").trim()} knowledge check`;
}

// ------------------------------------------------------------------ reading gate
export function wordCount(text: string): number {
  return text.replace(/[#*|`>-]/g, " ").split(/\s+/).filter(Boolean).length;
}

/** Minimum reading time for one document: words at 200 wpm, at least 20 s, at most 5 min. */
export function minReadSeconds(doc: { body: string }): number {
  const s = Math.round((wordCount(doc.body) / VERIFY.READ_WPM) * 60);
  return Math.min(VERIFY.READ_MAX_S, Math.max(VERIFY.READ_MIN_S, s));
}

export interface GateDoc {
  id: string;
  title: string;
  seconds: number;
  need: number;
  end: boolean;
  done: boolean;
}

/**
 * The knowledge check unlocks only when, for EVERY linked document, the joiner scrolled to the end AND spent the
 * minimum reading time on it. Reading is self-paced; nothing else is checked.
 */
export function readingGate(task: Pick<Task, "read_progress">, docs: { id: string; title: string; body: string }[]): { ready: boolean; docs: GateDoc[]; done: number } {
  const rows = docs.map((d) => {
    const p = task.read_progress?.[d.id] ?? { s: 0, end: false };
    const need = minReadSeconds(d);
    return { id: d.id, title: d.title, seconds: Math.round(p.s), need, end: !!p.end, done: !!p.end && p.s >= need };
  });
  const done = rows.filter((r) => r.done).length;
  return { ready: rows.length > 0 && done === rows.length, docs: rows, done };
}

/** What's still missing for one document, in plain words. */
export function gateHint(d: GateDoc): string {
  if (d.done) return "read";
  const parts = [];
  if (!d.end) parts.push("scroll to the end");
  if (d.seconds < d.need) parts.push(`${d.need - d.seconds} s more reading`);
  return parts.join(" · ");
}

// ------------------------------------------------------------------ integrity signals
/** Neutral wording for managers / HR. Signals are never used to block or to score. */
export function integrityLines(a: Pick<QuizAttemptSummary, "duration_s" | "signals" | "passed">): string[] {
  const out: string[] = [];
  const s = a.signals;
  const times = (n: number) => (n === 1 ? "once" : `${n} times`);
  if (s?.tab_switches) out.push(`Left the tab ${times(s.tab_switches)}`);
  if (s?.pastes) out.push(`Pasted into the reflection box ${times(s.pastes)}`);
  if (a.duration_s !== null && a.duration_s !== undefined && a.duration_s < VERIFY.FAST_PASS_SECONDS) out.push(`Finished in ${a.duration_s} s`);
  if (s?.over_time) out.push("Submitted after the time limit");
  return out;
}

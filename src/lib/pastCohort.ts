// What worked for past joiners — computed in code from the fictional earlier cohort (src/data/pastCohort.ts), never by
// the AI. Pure: success patterns (lift, sample size, "correlation, not proof"), the check on any AI wording of them,
// mentor suggestions, the role's practice checklist, the journey-map tips, and go-live readiness against what
// successful past joiners had at Day 30. FAIRNESS: only onboarding behaviour and outcomes are used.
import { PAST_COHORT, PAST_COHORT_LABEL, type PastJoiner } from "@/data/pastCohort";
import { roleTip } from "@/data/milestoneRewards";
import { addDays, journeyDay } from "./dates";
import type { Employee, Feedback, QuizAttemptSummary, Task } from "./types";

export { PAST_COHORT_LABEL };
export const CORRELATION_NOTE = "Correlation, not proof";
/** Small-sample guard: a pattern with fewer than this many people in either group is an early signal — shown, but it
 *  never drives a recommendation, a map tip or the practice checklist (the default / rules choice is used instead). */
export const MIN_GROUP = 10;
export const EARLY_SIGNAL = "Early signal (small sample)";

/** A strong outcome: a 90-day review of 4 or 5 and still at AceVector after 12 months. */
export const goodOutcome = (p: PastJoiner) => p.review_rating >= 4 && p.retained_12m;

export type BehaviourId = "shadow_by_25" | "buddy_2plus_m1" | "check_first_try" | "manager_3plus_m1" | "posh_week1" | "kra_by_16";
export const BEHAVIOURS: { id: BehaviourId; label: string; step: string; test: (p: PastJoiner) => boolean; numbers: number[] }[] = [
  { id: "shadow_by_25", label: "finished shadowing by Day 25", step: "Finish role shadowing by Day 25: watch, try, then get feedback", test: (p) => p.shadow_done_day !== null && p.shadow_done_day <= 25, numbers: [25] },
  { id: "buddy_2plus_m1", label: "had 2+ buddy calls in month 1", step: "Have at least 2 calls with your buddy in month 1", test: (p) => p.buddy_calls_m1 >= 2, numbers: [2, 1] },
  { id: "check_first_try", label: "passed the job check first try", step: "Read the job material fully before the job check, to pass it first try", test: (p) => p.job_check_first_try, numbers: [] },
  { id: "manager_3plus_m1", label: "had 3+ check-ins with their manager in month 1", step: "Book 3 or more check-ins with your manager in month 1", test: (p) => p.manager_calls_m1 >= 3, numbers: [3, 1] },
  { id: "posh_week1", label: "finished POSH & PII in week 1", step: "Finish POSH & PII training in week 1", test: (p) => p.posh_done_day <= 7, numbers: [1] },
  { id: "kra_by_16", label: "agreed their KRAs by Day 16", step: "Agree your KRAs with your manager by Day 16", test: (p) => p.kra_day !== null && p.kra_day <= 16, numbers: [16] },
];

export interface Pattern {
  id: string;
  behaviour: BehaviourId;
  label: string;
  /** A department, or "All departments". */
  scope: string;
  n: number;
  nWith: number;
  nWithout: number;
  /** % with a strong outcome among those who did / didn't. */
  pWith: number;
  pWithout: number;
  /** pWith ÷ pWithout, one decimal. */
  lift: number;
  /** Fewer than MIN_GROUP people in either group: shown as an early signal, never acted on. */
  early: boolean;
}

export const PATTERN_RULES = { MIN_WITH: 4, MIN_WITHOUT: 3, MIN_LIFT: 1.3 } as const;
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

/** Every behaviour × scope that clears the minimum sample sizes and lift, strongest first. */
export function successPatterns(cohort: PastJoiner[] = PAST_COHORT): Pattern[] {
  const scopes = ["All departments", ...[...new Set(cohort.map((p) => p.department))]];
  const out: Pattern[] = [];
  for (const scope of scopes) {
    const rows = scope === "All departments" ? cohort : cohort.filter((p) => p.department === scope);
    for (const b of BEHAVIOURS) {
      const yes = rows.filter(b.test);
      const no = rows.filter((p) => !b.test(p));
      if (yes.length < PATTERN_RULES.MIN_WITH || no.length < PATTERN_RULES.MIN_WITHOUT) continue;
      const pWith = pct(yes.filter(goodOutcome).length, yes.length);
      const pWithout = pct(no.filter(goodOutcome).length, no.length);
      if (!pWithout) continue; // no comparison possible: never shown as a pattern
      const lift = Math.round((pWith / pWithout) * 10) / 10;
      if (lift < PATTERN_RULES.MIN_LIFT) continue;
      out.push({ id: `${scope === "All departments" ? "all" : scope.toLowerCase().replace(/\s+/g, "_")}:${b.id}`, behaviour: b.id, label: b.label, scope, n: rows.length, nWith: yes.length, nWithout: no.length, pWith, pWithout, lift, early: yes.length < MIN_GROUP || no.length < MIN_GROUP });
    }
  }
  return out.sort((a, b) => b.lift - a.lift || b.n - a.n || a.id.localeCompare(b.id));
}

/** The patterns that may be ACTED ON for a department (its own first, then company-wide ones for other behaviours).
 *  Early signals (small samples) are left out: they're shown in the HR panel only. */
export function patternsFor(department: string, cohort: PastJoiner[] = PAST_COHORT): Pattern[] {
  const all = successPatterns(cohort).filter((p) => !p.early);
  const own = all.filter((p) => p.scope === department);
  return [...own, ...all.filter((p) => p.scope === "All departments" && !own.some((o) => o.behaviour === p.behaviour))];
}

const who = (p: Pattern) => (p.scope === "All departments" ? "Past joiners" : `Past ${p.scope} joiners`);
/** The rules sentence for a pattern (every number from the stats). */
export function patternSentence(p: Pattern): string {
  return `${who(p)} who ${p.label} onboarded well ${p.pWith}% of the time, vs ${p.pWithout}% of those who didn't: ${p.lift}× (${p.nWith} vs ${p.nWithout} joiners). ${CORRELATION_NOTE}.`;
}

const numbersIn = (s: string) => (s.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
/** An AI wording of a pattern is used only if every number in it is one of the computed stats, it keeps the sample
 *  size, says it's a correlation, and names nobody. */
export function validPatternSentence(text: string, p: Pattern): boolean {
  const t = text.trim();
  if (t.length < 30 || t.length > 260) return false;
  const allowed = new Set([p.n, p.nWith, p.nWithout, p.pWith, p.pWithout, p.lift, ...(BEHAVIOURS.find((b) => b.id === p.behaviour)?.numbers ?? [])]);
  if (!numbersIn(t).every((x) => allowed.has(x))) return false;
  if (!numbersIn(t).includes(p.nWith) && !numbersIn(t).includes(p.n)) return false;
  if (!/correlation|not proof|doesn't prove|does not prove/i.test(t)) return false;
  if (PAST_COHORT.some((c) => t.includes(c.name.split(" ")[0]))) return false;
  return true;
}

// ------------------------------------------------------------------ mentors
export interface MentorPublic {
  id: string;
  name: string;
  designation: string;
  label: "mentor";
}
export interface MentorSuggestion extends MentorPublic {
  department: string;
  sameRole: boolean;
  /** For the manager: no scores or reviews. */
  reason: string;
  /** HR only. */
  hr: { review_rating: number; check_score: number; shadow_done_day: number | null; years_in_role: number; score: number };
}

/** Past joiners still at AceVector who onboarded well and opted in to mentor, in the joiner's department, ranked by
 *  role match, then outcome (review, early shadowing, check score). Uses no personal attribute. */
export function suggestMentors(joiner: Pick<Employee, "department" | "designation">, cohort: PastJoiner[] = PAST_COHORT, limit = 3): MentorSuggestion[] {
  return cohort
    .filter((p) => p.mentor_opt_in && p.retained_12m && p.review_rating >= 4 && p.department === joiner.department)
    .map((p) => {
      const sameRole = p.designation.toLowerCase() === joiner.designation.toLowerCase();
      const score = (sameRole ? 100 : 0) + p.review_rating * 10 + (p.shadow_done_day !== null && p.shadow_done_day <= 25 ? 5 : 0) + Math.round(p.check_score / 10);
      return {
        id: p.id,
        name: p.name,
        designation: p.designation,
        label: "mentor" as const,
        department: p.department,
        sameRole,
        reason: `${sameRole ? `Same role (${p.designation})` : `Same department (${p.department}, ${p.designation})`}, ${p.years_in_role} years in the role, onboarded well in the earlier cohort and opted in to mentor.`,
        hr: { review_rating: p.review_rating, check_score: p.check_score, shadow_done_day: p.shadow_done_day, years_in_role: p.years_in_role, score },
      };
    })
    .sort((a, b) => b.hr.score - a.hr.score || a.id.localeCompare(b.id))
    .slice(0, limit);
}
/** What a joiner may see of a mentor: name, role and "mentor" — never scores or reviews. */
export const mentorForJoiner = (m: MentorSuggestion): MentorPublic => ({ id: m.id, name: m.name, designation: m.designation, label: "mentor" });

// ------------------------------------------------------------------ practice checklist + map tips
export interface ChecklistStep {
  behaviour: BehaviourId;
  step: string;
  source: Pattern;
}
/** What successful past joiners in this department did, strongest pattern first, each with its source. */
export function practiceChecklist(department: string, cohort: PastJoiner[] = PAST_COHORT, limit = 5): ChecklistStep[] {
  return patternsFor(department, cohort)
    .slice(0, limit)
    .map((p) => ({ behaviour: p.behaviour, step: BEHAVIOURS.find((b) => b.id === p.behaviour)!.step, source: p }));
}

/** The journey map's "tip from a past joiner": the strongest pattern for the joiner's department, or null. */
export function patternTip(department: string, cohort: PastJoiner[] = PAST_COHORT): { text: string; from: string } | null {
  const p = patternsFor(department, cohort)[0];
  if (!p) return null;
  return { text: `${BEHAVIOURS.find((b) => b.id === p.behaviour)!.step}. ${who(p)} who did onboarded well ${p.pWith}% of the time vs ${p.pWithout}% (${p.nWith} vs ${p.nWithout} joiners).`, from: `${PAST_COHORT_LABEL} · ${CORRELATION_NOTE.toLowerCase()}` };
}

/** The map's mystery-box tip: from the past cohort's strongest pattern for the joiner's department; the curated
 *  tips (src/data/milestoneRewards.ts) when there's none. */
export function mapTip(designation: string, department: string, cohort: PastJoiner[] = PAST_COHORT): { text: string; from: string; source: "pattern" | "curated" } {
  const p = patternTip(department, cohort);
  return p ? { ...p, source: "pattern" } : { ...roleTip(designation, department), source: "curated" };
}

// ------------------------------------------------------------------ "behind a pattern" (adaptive learning)
/** A pattern the joiner is falling behind on, from their own tasks, or null. Shadowing not started by Day 20,
 *  POSH & PII not done after week 1, KRAs not agreed after Day 16. */
export function behindPattern(joiner: Employee, tasks: Task[], today: string, cohort: PastJoiner[] = PAST_COHORT): { pattern: Pattern; task: Task } | null {
  if (!joiner.joining_date) return null;
  const day = journeyDay(joiner.joining_date, today);
  const mine = (key: string) => tasks.find((t) => t.id === `${joiner.id}__${key}`);
  const checks: { behaviour: BehaviourId; key: string; behind: (t: Task) => boolean }[] = [
    { behaviour: "shadow_by_25", key: "role_shadowing", behind: (t) => day >= 20 && t.status === "not_started" },
    { behaviour: "posh_week1", key: "posh_pii", behind: (t) => day > 7 && t.status !== "completed" },
    { behaviour: "kra_by_16", key: "kra", behind: (t) => day > 16 && t.status !== "completed" },
  ];
  const patterns = patternsFor(joiner.department, cohort);
  for (const c of checks) {
    const t = mine(c.key);
    const p = patterns.find((x) => x.behaviour === c.behaviour);
    if (t && p && c.behind(t)) return { pattern: p, task: t };
  }
  return null;
}

// ------------------------------------------------------------------ go-live readiness (Day 30)
export interface ReadinessEvidence {
  /** Share of mandatory items due by Day 30 that are completed (with their evidence where they need it). */
  mandatoryShare: number;
  mandatoryDone: number;
  mandatoryTotal: number;
  /** Average knowledge-check score (%), or null without a submitted check. */
  checkAvg: number | null;
  shadowingDone: boolean;
  managerFeedback: boolean;
  /** Day-30 survey (1–5), or null. */
  survey30: number | null;
}
export const READINESS_WEIGHTS = { mandatory: 30, checks: 20, shadowing: 20, feedback: 15, survey: 15 } as const;

export function readinessScore(e: Pick<ReadinessEvidence, "mandatoryShare" | "checkAvg" | "shadowingDone" | "managerFeedback" | "survey30">): number {
  const w = READINESS_WEIGHTS;
  return Math.round(w.mandatory * e.mandatoryShare + w.checks * ((e.checkAvg ?? 0) / 100) + w.shadowing * (e.shadowingDone ? 1 : 0) + w.feedback * (e.managerFeedback ? 1 : 0) + w.survey * (e.survey30 ? e.survey30 / 5 : 0));
}

/** The same score for successful past joiners at Day 30 (their department, else everyone): the benchmark. */
export function readinessBenchmark(department: string, cohort: PastJoiner[] = PAST_COHORT): { score: number; n: number; scope: string } {
  const own = cohort.filter((p) => p.department === department && goodOutcome(p));
  const rows = own.length >= 3 ? own : cohort.filter(goodOutcome);
  const scores = rows.map((p) => readinessScore({ mandatoryShare: p.mandatory_done_by_d30 ? 1 : 0.7, checkAvg: p.check_score, shadowingDone: p.shadow_done_day !== null && p.shadow_done_day <= 30, managerFeedback: p.manager_calls_m1 >= 1, survey30: p.survey30 }));
  return { score: Math.round(scores.reduce((a, b) => a + b, 0) / Math.max(1, scores.length)), n: rows.length, scope: own.length >= 3 ? department : "All departments" };
}

export function readinessEvidence(joiner: Employee, tasks: Task[], attempts: Pick<QuizAttemptSummary, "employee_id" | "score" | "total" | "submitted_at">[], feedback: Pick<Feedback, "employee_id" | "kind" | "rating">[]): ReadinessEvidence {
  const d30 = addDays(joiner.joining_date!, 30);
  const mine = tasks.filter((t) => t.employee_id === joiner.id);
  const mandatory = mine.filter((t) => t.mandatory && t.due_date <= d30 && t.status !== "not_needed" && !t.id.endsWith("__go_live"));
  const done = mandatory.filter((t) => t.status === "completed" && (t.verify === "none" || !!t.verified_by));
  const scored = attempts.filter((a) => a.employee_id === joiner.id && a.submitted_at && a.score !== null && a.total > 0);
  const survey = feedback.find((f) => f.employee_id === joiner.id && f.kind === "day30_survey");
  return {
    mandatoryShare: mandatory.length ? done.length / mandatory.length : 1,
    mandatoryDone: done.length,
    mandatoryTotal: mandatory.length,
    checkAvg: scored.length ? Math.round(scored.reduce((s, a) => s + (a.score! / a.total) * 100, 0) / scored.length) : null,
    shadowingDone: mine.some((t) => t.id.endsWith("__role_shadowing") && t.status === "completed"),
    managerFeedback: feedback.some((f) => f.employee_id === joiner.id && f.kind === "manager_note"),
    survey30: survey?.rating ?? null,
  };
}

export interface Readiness {
  evidence: ReadinessEvidence;
  score: number;
  benchmark: { score: number; n: number; scope: string };
  verdict: "ready" | "extend";
  extendDays: number;
  steps: string[];
  /** Signals as "label: value" lines (shown with the score). */
  signals: { label: string; value: string; ok: boolean }[];
  wentLive: string | null;
}
export const READINESS_NOTE = "An estimate, not a fact: the manager decides.";

/** Ready when every mandatory item is done and the score is within 10 points of the benchmark; else extend by 5 days
 *  per missing step (at most 15), with the steps. Never applied automatically. */
export function goLiveReadiness(joiner: Employee, tasks: Task[], attempts: Parameters<typeof readinessEvidence>[2], feedback: Parameters<typeof readinessEvidence>[3], cohort: PastJoiner[] = PAST_COHORT): Readiness {
  const e = readinessEvidence(joiner, tasks, attempts, feedback);
  const score = readinessScore(e);
  const benchmark = readinessBenchmark(joiner.department, cohort);
  const steps: string[] = [];
  if (e.mandatoryShare < 1) steps.push(`Finish the mandatory items (${e.mandatoryDone} of ${e.mandatoryTotal} done)`);
  if (e.checkAvg === null || e.checkAvg < 80) steps.push(e.checkAvg === null ? "Take the job knowledge check" : `Retake a knowledge check (average ${e.checkAvg}%)`);
  if (!e.shadowingDone) steps.push("Complete role shadowing with a mentor");
  if (!e.managerFeedback) steps.push("Manager writes a feedback note");
  if (!e.survey30) steps.push("Fill in the 30-day survey");
  const ready = e.mandatoryShare === 1 && score >= benchmark.score - 10;
  const golive = tasks.find((t) => t.id === `${joiner.id}__go_live`);
  return {
    evidence: e,
    score,
    benchmark,
    verdict: ready ? "ready" : "extend",
    extendDays: ready ? 0 : Math.min(15, Math.max(5, 5 * steps.length)),
    steps: ready ? [] : steps,
    signals: [
      { label: "Mandatory items done by Day 30", value: `${e.mandatoryDone} of ${e.mandatoryTotal}`, ok: e.mandatoryShare === 1 },
      { label: "Knowledge checks (average)", value: e.checkAvg === null ? "none yet" : `${e.checkAvg}%`, ok: (e.checkAvg ?? 0) >= 80 },
      { label: "Role shadowing", value: e.shadowingDone ? "done" : "not done", ok: e.shadowingDone },
      { label: "Manager feedback", value: e.managerFeedback ? "written" : "none yet", ok: e.managerFeedback },
      { label: "30-day survey", value: e.survey30 ? `${e.survey30}/5` : "not yet", ok: (e.survey30 ?? 0) >= 4 },
    ],
    wentLive: golive?.status === "completed" ? (golive.completed_at?.slice(0, 10) ?? golive.due_date) : null,
  };
}

// ------------------------------------------------------------------ who gets a suggestion / an assessment
/** A mentor is suggested while the joiner has started and their role shadowing isn't done. */
export function wantsMentor(j: Employee, tasks: Task[], today: string): boolean {
  const t = tasks.find((x) => x.id === `${j.id}__role_shadowing`);
  return !!t && !!j.joining_date && j.joining_date <= today && t.status !== "completed" && t.status !== "not_needed";
}
/** Readiness is assessed from Day 25 (and kept afterwards as the record). */
export const readinessDue = (j: Employee, today: string) => !!j.joining_date && journeyDay(j.joining_date, today) >= 25;

/** For the "AI did this" card: joiners with a mentor suggestion now, and open go-live readiness assessments. */
export function learningWork(employees: Employee[], tasks: Task[], today: string, cohort: PastJoiner[] = PAST_COHORT): { mentorSuggestions: number; readinessAssessments: number } {
  const joiners = employees.filter((e) => e.role === "joiner");
  const live = (j: Employee) => tasks.some((t) => t.id === `${j.id}__go_live` && t.status === "completed");
  return {
    mentorSuggestions: joiners.filter((j) => wantsMentor(j, tasks, today) && suggestMentors(j, cohort).length > 0).length,
    readinessAssessments: joiners.filter((j) => readinessDue(j, today) && !live(j)).length,
  };
}

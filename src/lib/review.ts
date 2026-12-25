// 90-day review pack: one page compiled from the data, for the People Partner and the manager. Pure.
// Every number comes from the rules (progress, health, evidence); the AI summary (server) only words it, and
// the rules version below is the fallback and the source of the facts the model may use.
import { alignment, ALIGNMENT_LABEL, type AlignmentStatus } from "./expectations";
import { addDays, diffDays, journeyDay } from "./dates";
import { BAND_LABEL, computeHealth, selfReportedMandatory, type Band } from "./health";
import { pulsesOf, pulseTrend, trendLabel } from "./pulse";
import { expectedProgress, overdueTasks, phaseProgress, progress } from "./rules";
import { asOf } from "./timeline";
import type { Employee, FeedbackKind, Phase, Snapshot, Task } from "./types";
import { checkName, isQuiz } from "./verification";

export const REVIEW = {
  /** "Prepare 90-day review" shows from this many days before Day 90 to this many days after. */
  WINDOW_DAYS: 7,
  DAY: 90,
  /** Health history: one point every this many days. */
  HISTORY_STEP_DAYS: 14,
} as const;

export function reviewEligible(joiner: Pick<Employee, "role" | "joining_date">, today: string): boolean {
  if (joiner.role !== "joiner" || !joiner.joining_date) return false;
  const day = journeyDay(joiner.joining_date, today);
  return Math.abs(day - REVIEW.DAY) <= REVIEW.WINDOW_DAYS;
}

/** Who may open a joiner's review pack: HR, or the joiner's manager. */
export function canSeeReview(viewer: Pick<Employee, "id" | "role">, joiner: Pick<Employee, "manager_id">): boolean {
  return viewer.role === "hr" || (viewer.role === "manager" && joiner.manager_id === viewer.id);
}

const PHASE_LABEL: Record<Phase, string> = { pre: "Pre-joining", onboarding: "Onboarding (Day 1–30)", post: "Post-onboarding (Day 30–90)" };
const KIND_LABEL: Record<FeedbackKind, string> = { manager_note: "Manager note", buddy_note: "Buddy note", day30_survey: "Day-30 survey", day90_survey: "Day-90 survey", week1_checkin: "Week-1 check-in", day60_survey: "Day-60 survey", expectations: "Expectations", success_measures: "Success measures" };
const PACK_KINDS: FeedbackKind[] = ["manager_note", "buddy_note", "week1_checkin", "day30_survey", "day60_survey", "day90_survey"];

export interface ReviewPack {
  today: string;
  joiner: { id: string; name: string; designation: string; department: string; day: number; joining_date: string };
  manager: string | null;
  buddy: string | null;
  progress: number;
  expected: number;
  phases: { key: Phase; label: string; done: number; total: number; pct: number }[];
  evidence: { verified: number; selfReported: number; completed: number; total: number; selfReportedMandatory: string[] };
  checks: { title: string; score: number | null; total: number | null; passed: boolean; attempts: number; date: string | null; note: string | null }[];
  feedback: { kind: string; author: string; rating: number | null; date: string; quote: string; survey: boolean }[];
  pulse: { trend: { week: string; score: number }[]; label: string | null; average: number | null; blockers: { week: string; text: string }[] };
  health: { score: number; band: Band; bandLabel: string; signals: { label: string; detail: string; points: number }[] };
  history: { date: string; day: number; score: number; band: Band }[];
  open: { title: string; due: string; overdueDays: number; mandatory: boolean; owner: string }[];
  /** Expectation check (rules): status and the main difference, quoted. */
  expectations: { status: AlignmentStatus; label: string; expected: string; measures: string } | null;
}

export function buildReviewPack(snap: Snapshot, joinerId: string): ReviewPack | null {
  const j = snap.employees.find((e) => e.id === joinerId && e.role === "joiner");
  if (!j || !j.joining_date) return null;
  const name = (id: string | null) => snap.employees.find((e) => e.id === id)?.name ?? null;
  const tasks = snap.tasks.filter((t) => t.employee_id === j.id);
  const day = journeyDay(j.joining_date, snap.today);
  const ph = phaseProgress(tasks);
  const completed = tasks.filter((t) => t.status === "completed");
  const health = computeHealth(j, tasks, snap.feedback, snap.today, snap.quiz_attempts, snap.pulses);

  // Knowledge checks: the latest attempt per check, how many tries; seed completions show as verified before tracking.
  const attempts = snap.quiz_attempts.filter((a) => a.employee_id === j.id && a.score !== null);
  const checks = tasks
    .filter((t) => isQuiz(t.verify))
    .map((t) => {
      const mine = attempts.filter((a) => a.task_id === t.id).sort((a, b) => String(a.submitted_at).localeCompare(String(b.submitted_at)));
      const last = mine.find((a) => a.passed) ?? mine[mine.length - 1];
      return {
        title: checkName(t.title),
        score: last?.score ?? null,
        total: last?.total ?? null,
        passed: last ? last.passed : t.status === "completed" && !!t.verified_by,
        attempts: mine.length,
        date: last?.on_date ?? (t.completed_at ? t.completed_at.slice(0, 10) : null),
        note: last ? null : t.status === "completed" ? "Completed before checks were tracked" : "Not taken yet",
      };
    });

  const feedback = snap.feedback
    .filter((f) => f.employee_id === j.id && PACK_KINDS.includes(f.kind) && f.text.trim())
    .map((f) => ({ kind: KIND_LABEL[f.kind], author: name(f.author_id) ?? "?", rating: f.rating, date: f.created_at.slice(0, 10), quote: f.text, survey: f.kind.endsWith("_survey") }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const trend = pulseTrend(snap.pulses ?? [], j.id, snap.today, 13);
  const pulses = pulsesOf(snap.pulses ?? [], j.id, snap.today);

  // Health history: as it would have read on earlier days (time travel), every two weeks from Day 14, plus today.
  const history: ReviewPack["history"] = [];
  for (let d = REVIEW.HISTORY_STEP_DAYS; d < day; d += REVIEW.HISTORY_STEP_DAYS) {
    const date = addDays(j.joining_date, d);
    const past = asOf({ ...snap, today: date });
    const h = computeHealth(j, past.tasks.filter((t) => t.employee_id === j.id), past.feedback, date, past.quiz_attempts, past.pulses);
    history.push({ date, day: d, score: h.score, band: h.band });
  }
  history.push({ date: snap.today, day, score: health.score, band: health.band });

  const overdue = new Set(overdueTasks(tasks, snap.today).map((t) => t.id));
  const owner = (t: Task) => (t.owner_role === "it" ? "IT Helpdesk" : t.owner_role === "joiner" ? j.name.split(" ")[0] : (name(t.owner_id) ?? t.owner_role));

  return {
    today: snap.today,
    joiner: { id: j.id, name: j.name, designation: j.designation, department: j.department, day, joining_date: j.joining_date },
    manager: name(j.manager_id),
    buddy: name(j.buddy_id),
    progress: progress(tasks),
    expected: expectedProgress(tasks, snap.today),
    phases: (["pre", "onboarding", "post"] as Phase[]).map((k) => ({ key: k, label: PHASE_LABEL[k], ...ph[k] })),
    evidence: {
      verified: completed.filter((t) => !!t.verified_by || t.verify === "none").length,
      selfReported: completed.filter((t) => t.verify !== "none" && !t.verified_by).length,
      completed: completed.length,
      total: tasks.length,
      selfReportedMandatory: tasks.filter(selfReportedMandatory).map((t) => t.title),
    },
    checks,
    feedback,
    pulse: {
      trend,
      label: trendLabel(trend),
      average: pulses.length ? Math.round((pulses.reduce((s, p) => s + p.score, 0) / pulses.length) * 10) / 10 : null,
      blockers: pulses.filter((p) => p.blocker).map((p) => ({ week: p.week_start, text: p.blocker! })),
    },
    health: { score: health.score, band: health.band, bandLabel: BAND_LABEL[health.band], signals: health.signals.map(({ label, detail, points }) => ({ label, detail, points })) },
    history,
    expectations: (() => {
      const a = alignment(snap.feedback, j.id);
      if (!a) return null;
      const d = a.differences[0];
      return { status: a.status, label: ALIGNMENT_LABEL[a.status], expected: d?.expected || a.expectations.work, measures: d?.measures || a.measures };
    })(),
    open: tasks
      .filter((t) => t.status !== "completed")
      .sort((a, b) => a.due_date.localeCompare(b.due_date))
      .map((t) => ({ title: t.title, due: t.due_date, overdueDays: overdue.has(t.id) ? diffDays(t.due_date, snap.today) : 0, mandatory: t.mandatory, owner: owner(t) })),
  };
}

export interface ReviewSummary {
  strengths: string[];
  watchOuts: { text: string; evidence: string }[];
  talkingPoints: string[];
}

/** Rules summary: the fallback, and the facts the LLM may reword. Every line points at data in the pack. */
export function rulesReviewSummary(p: ReviewPack): ReviewSummary {
  const first = p.joiner.name.split(" ")[0];
  const strengths: string[] = [];
  const watchOuts: ReviewSummary["watchOuts"] = [];
  if (p.progress >= p.expected) strengths.push(`On or ahead of plan: ${p.progress}% of onboarding done vs ${p.expected}% expected by Day ${p.joiner.day}.`);
  const passed = p.checks.filter((c) => c.passed && c.score !== null);
  if (passed.length) strengths.push(`Passed ${passed.length} knowledge check${passed.length > 1 ? "s" : ""} (${passed.map((c) => `${c.title} ${c.score}/${c.total}`).join(", ")}).`);
  const praise = p.feedback.filter((f) => (f.rating ?? 0) >= 4);
  if (praise.length) strengths.push(`${praise[praise.length - 1].kind} (${praise[praise.length - 1].author}, ${praise[praise.length - 1].rating}/5): “${trim(praise[praise.length - 1].quote)}”`);
  if (p.pulse.average !== null && p.pulse.average >= 4) strengths.push(`Weekly pulse averages ${p.pulse.average}/5${p.pulse.label ? `, ${p.pulse.label}` : ""}.`);
  if (p.evidence.completed && !p.evidence.selfReported) strengths.push(`All ${p.evidence.completed} completed items are verified — none self-reported.`);

  const overdue = p.open.filter((o) => o.overdueDays > 0);
  if (overdue.length) watchOuts.push({ text: `${overdue.length} item${overdue.length > 1 ? "s" : ""} overdue`, evidence: overdue.slice(0, 3).map((o) => `${o.title} (${o.overdueDays}d late)`).join(", ") });
  if (p.expectations && p.expectations.status !== "aligned") watchOuts.push({ text: `Expectation check: ${p.expectations.label.toLowerCase()}`, evidence: `Expected “${trim(p.expectations.expected)}”; success measures say “${trim(p.expectations.measures)}”` });
  if (p.evidence.selfReportedMandatory.length) watchOuts.push({ text: "Mandatory item marked done without its evidence", evidence: p.evidence.selfReportedMandatory.join(", ") });
  const retries = p.checks.filter((c) => c.attempts > 1);
  if (retries.length) watchOuts.push({ text: "Needed more than one try on a knowledge check", evidence: retries.map((c) => `${c.title}: ${c.attempts} attempts`).join(", ") });
  const low = p.feedback.filter((f) => f.rating !== null && f.rating <= 2);
  if (low.length) watchOuts.push({ text: "Low rating in feedback", evidence: `${low[0].kind}, ${low[0].rating}/5: “${trim(low[0].quote)}”` });
  if (p.pulse.label === "trending down") watchOuts.push({ text: "Weekly pulse trending down", evidence: p.pulse.trend.map((t) => `${t.score}/5`).join(" → ") });
  if (p.pulse.blockers.length) watchOuts.push({ text: "Blockers mentioned in the weekly pulse", evidence: `“${trim(p.pulse.blockers[p.pulse.blockers.length - 1].text)}”` });
  for (const s of p.health.signals.filter((x) => x.points < 0 && !["behind", "mandatory_overdue", "pulse"].includes(labelKey(x.label))).slice(0, 1)) watchOuts.push({ text: s.label, evidence: s.detail });

  const talkingPoints: string[] = [];
  if (praise.length || passed.length) talkingPoints.push(`What has gone best in the first 90 days, and what helped most${praise.length ? ` — ${praise[praise.length - 1].author.split(" ")[0]}'s ${praise[praise.length - 1].kind.toLowerCase()} is a good starting point` : ""}?`);
  if (watchOuts.length) talkingPoints.push(`${watchOuts[0].text}: what got in the way, and what support would help?`);
  const nextOpen = p.open.find((o) => o.overdueDays === 0);
  talkingPoints.push(nextOpen ? `Next: agree goals for the coming quarter and the plan for “${nextOpen.title}”.` : "Next: agree goals and KRAs for the coming quarter.");
  if (talkingPoints.length < 3) talkingPoints.unshift(`How is ${first} finding the role compared with what they expected on Day 1?`);
  return { strengths: strengths.slice(0, 4), watchOuts: watchOuts.slice(0, 4), talkingPoints: talkingPoints.slice(0, 3) };
}

const labelKey = (label: string) => (label.startsWith("Behind") ? "behind" : label.startsWith("Mandatory") ? "mandatory_overdue" : label.startsWith("Low weekly") ? "pulse" : label);
function trim(s: string, n = 120): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

/** What the summary depends on: if none of it changed, the cached AI summary is still right. */
export function reviewFingerprint(p: ReviewPack): string {
  return JSON.stringify([p.joiner.id, p.progress, p.health.score, p.evidence, p.checks.map((c) => [c.title, c.score, c.attempts]), p.feedback.map((f) => [f.date, f.rating, f.quote.length]), p.pulse.trend, p.open.map((o) => [o.title, o.overdueDays])]);
}

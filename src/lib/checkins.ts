// Survey cadence: Week-1 check-in · Day-30 survey · Day-60 survey · Day-90 survey, plus the pre-joining expectations.
// Day-30 and Day-90 are plan tasks (their windows come from the task dates). Week-1 and Day-60 are check-ins with a
// fixed journey-day window and no task, so adding them doesn't change anyone's progress. Pure rules.
import { diffDays, addDays } from "./dates";
import { SURVEY_ACTIVITY, surveyOpen } from "./rules";
import type { Employee, Feedback, FeedbackKind, Task } from "./types";

export const CHECKIN_WINDOWS = {
  /** Journey days the form is open (inclusive). Day 0 = joining date. */
  week1_checkin: { from: 5, to: 10 },
  day60_survey: { from: 60, to: 65 },
  /** Before Day 0, and still accepted in the first month if it was missed. */
  expectations: { from: -14, to: 30 },
} as const;
export type CheckinKind = keyof typeof CHECKIN_WINDOWS;

export type Choice = "yes" | "partly" | "no";
export const CHOICE_LABEL: Record<Choice, string> = { yes: "Yes", partly: "Partly", no: "Not yet" };
export const CHOICE_SCORE: Record<Choice, number> = { yes: 5, partly: 3, no: 1 };

export const WEEK1_QUESTIONS = [
  { key: "setup", q: "Is your setup ready (laptop, accounts, tools)?" },
  { key: "who_to_ask", q: "Do you know who to ask for what?" },
  { key: "clarity", q: "Are your first tasks clear?" },
] as const;

export const DAY60_QUESTIONS = [
  { key: "integration", q: "How well do you feel part of the team?", type: "scale" },
  { key: "confidence", q: "How confident do you feel in your role?", type: "scale" },
  { key: "blockers", q: "Anything still unresolved or blocking you?", type: "text" },
] as const;

export const CHECKPOINTS: { kind: FeedbackKind; title: string; short: string }[] = [
  { kind: "week1_checkin", title: "Week-1 check-in", short: "Week 1" },
  { kind: "day30_survey", title: "30-Day Survey", short: "Day 30" },
  { kind: "day60_survey", title: "60-Day Survey", short: "Day 60" },
  { kind: "day90_survey", title: "90-Day Survey", short: "Day 90" },
];

export interface CheckpointState {
  kind: FeedbackKind;
  title: string;
  state: "done" | "open" | "locked" | "closed";
  opens: string | null;
  due: string | null;
  answer: Feedback | null;
}

/** Open / locked / done / closed for one checkpoint, the same card pattern for all four. */
export function checkpointState(kind: FeedbackKind, joiner: Employee, tasks: Task[], feedback: Feedback[], today: string): CheckpointState {
  const title = CHECKPOINTS.find((c) => c.kind === kind)?.title ?? kind;
  const answer = feedback.filter((f) => f.employee_id === joiner.id && f.kind === kind).sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
  if (kind === "day30_survey" || kind === "day90_survey") {
    const task = tasks.find((t) => t.employee_id === joiner.id && t.id.endsWith(`__${SURVEY_ACTIVITY[kind]}`));
    const done = !!answer || task?.status === "completed";
    const open = surveyOpen(kind, tasks.filter((t) => t.employee_id === joiner.id), today);
    return { kind, title, state: done ? "done" : open ? "open" : "locked", opens: task?.start_date ?? null, due: task?.due_date ?? null, answer };
  }
  const w = CHECKIN_WINDOWS[kind as CheckinKind];
  if (!w || !joiner.joining_date) return { kind, title, state: "locked", opens: null, due: null, answer };
  const opens = addDays(joiner.joining_date, w.from);
  const due = addDays(joiner.joining_date, w.to);
  const state = answer ? "done" : today < opens ? "locked" : today <= due ? "open" : "closed";
  return { kind, title, state, opens, due, answer };
}

export function checkinOpen(kind: CheckinKind, joiner: Employee, feedback: Feedback[], today: string): boolean {
  return checkpointState(kind, joiner, [], feedback, today).state === "open";
}

/** Days until a locked checkpoint opens. */
export const opensIn = (s: CheckpointState, today: string) => (s.opens ? diffDays(today, s.opens) : null);

/** A 1–5 score for a Week-1 check-in (average of its three answers), so the HR summary can show one number. */
export function week1Score(answers: Record<string, unknown> | null | undefined): number | null {
  const vals = WEEK1_QUESTIONS.map((q) => CHOICE_SCORE[answers?.[q.key] as Choice]).filter((v) => v !== undefined);
  return vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null;
}

export interface CheckpointSummary {
  kind: FeedbackKind;
  short: string;
  responses: number;
  /** Joiners for whom the checkpoint has opened. */
  eligible: number;
  average: number | null;
  /** Lowest-rated answer's text, as evidence (quoted, with who). */
  lowest: { joiner: string; rating: number; text: string } | null;
}

/** HR "Feedback & survey insights": the four checkpoints, response rate and average. Pure. */
export function checkpointSummaries(joiners: Employee[], tasks: Task[], feedback: Feedback[], today: string): CheckpointSummary[] {
  return CHECKPOINTS.map(({ kind, short }) => {
    const states = joiners.map((j) => ({ j, s: checkpointState(kind, j, tasks, feedback, today) }));
    const answered = states.filter((x) => x.s.answer);
    const ratings = answered.map((x) => ({ j: x.j, r: kind === "week1_checkin" ? week1Score(x.s.answer!.answers) : x.s.answer!.rating, text: x.s.answer!.text })).filter((x) => x.r !== null) as { j: Employee; r: number; text: string }[];
    const low = [...ratings].sort((a, b) => a.r - b.r)[0];
    return {
      kind,
      short,
      responses: answered.length,
      eligible: states.filter((x) => x.s.state !== "locked").length,
      average: ratings.length ? Math.round((ratings.reduce((a, b) => a + b.r, 0) / ratings.length) * 10) / 10 : null,
      lowest: low && low.r <= 3 && low.text ? { joiner: low.j.name, rating: low.r, text: low.text } : null,
    };
  });
}

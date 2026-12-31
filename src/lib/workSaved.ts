// "AI did this for you" — what the AI and the agents did in the last 7 days, and roughly how much HR time that is.
// Pure: counts come from rows that already exist (events, proposals, knowledge-check attempts, anonymous questions,
// the AI audit, the scenario bank). The minutes per task are fixed assumptions, listed here and shown in the UI.
import { addDays } from "./dates";

export const WORK_WINDOW_DAYS = 7;

/** Assumed minutes of HR work each task replaces. Change them here only: the card and its tooltip read this list. */
export const MINUTES_PER_TASK = {
  reminder: 5,
  plan_change: 15,
  knowledge_check: 20,
  scenario: 15,
  question: 5,
  reschedule: 10,
  risk_flag: 10,
  auto_approved: 2,
  welcome_email: 15,
  manager_brief: 30,
  success_measures: 30,
  kra: 20,
  mentor_suggestion: 15,
  learning_plan: 45,
  readiness: 20,
} as const;
export type WorkKind = keyof typeof MINUTES_PER_TASK;

export const WORK_LABEL: Record<WorkKind, { one: string; many: string; assumption: string }> = {
  reminder: { one: "reminder drafted", many: "reminders drafted", assumption: "writing a reminder to the right person" },
  plan_change: { one: "plan change drafted", many: "plan changes drafted", assumption: "re-planning a joiner's journey" },
  knowledge_check: { one: "knowledge check written & graded", many: "knowledge checks written & graded", assumption: "writing and marking a knowledge check" },
  scenario: { one: "scenario written & checked", many: "scenarios written & checked", assumption: "writing and checking a practice scenario" },
  question: { one: "question answered by Ask Pravah", many: "questions answered by Ask Pravah", assumption: "answering a policy question" },
  reschedule: { one: "meeting reschedule drafted", many: "meeting reschedules drafted", assumption: "finding a new slot and writing the notices" },
  risk_flag: { one: "at-risk joiner flagged", many: "at-risk joiners flagged", assumption: "reviewing a joiner's signals to spot risk" },
  auto_approved: { one: "item auto-approved by Autopilot", many: "items auto-approved by Autopilot", assumption: "opening, checking and approving a low-risk item" },
  welcome_email: { one: "welcome email drafted", many: "welcome emails drafted", assumption: "writing a joiner's personal Day-1 welcome email" },
  manager_brief: { one: "manager brief drafted", many: "manager briefs drafted", assumption: "writing a one-page brief for the hiring manager" },
  success_measures: { one: "set of success measures drafted", many: "sets of success measures drafted", assumption: "drafting 30/60/90-day success measures for a role" },
  kra: { one: "KRA draft written", many: "KRA drafts written", assumption: "turning success measures into 3–5 KRAs" },
  mentor_suggestion: { one: "mentor suggested", many: "mentors suggested", assumption: "finding a mentor in the same role who onboarded well and opted in" },
  learning_plan: { one: "learning plan generated", many: "learning plans generated", assumption: "building a role learning plan with resources and a short check" },
  readiness: { one: "go-live readiness assessed", many: "go-live readiness assessments", assumption: "pulling together a joiner's Day-30 go-live evidence" },
};
export const WORK_ORDER: WorkKind[] = ["reminder", "plan_change", "knowledge_check", "scenario", "question", "reschedule", "risk_flag", "auto_approved", "welcome_email", "manager_brief", "success_measures", "kra", "mentor_suggestion", "learning_plan", "readiness"];
/** Outcome learning (src/lib/learning.ts): each reward event (+1 / −1) is a learning update. Kept beside `counts`
 *  (not in it), with its own minutes and tooltip line; it's added to the card's total. */
export const LEARNING_UPDATE_MINUTES = 5;
export const LEARNING_LABEL = { one: "learning update (a result scored)", many: "learning updates (results scored)", assumption: "checking whether a reminder or intervention worked, and adjusting the approach" };
export const learningAssumption = () => `${LEARNING_LABEL.assumption}: ${LEARNING_UPDATE_MINUTES} min`;

/** Prompt 6 work, also kept beside `counts` (so older callers and their expectations are unchanged); in `minutes`. */
export const EXTRA_KINDS = ["morning_brief", "skip_level_brief", "cohort_grouping", "hrms_event", "overview"] as const;
export type ExtraKind = (typeof EXTRA_KINDS)[number];
export const EXTRA_MINUTES: Record<ExtraKind, number> = { morning_brief: 10, skip_level_brief: 30, cohort_grouping: 20, hrms_event: 20, overview: 30 };
export const EXTRA_LABEL: Record<ExtraKind, { one: string; many: string; assumption: string }> = {
  morning_brief: { one: "morning brief prepared", many: "morning briefs prepared", assumption: "pulling someone's morning brief together from the dashboards" },
  skip_level_brief: { one: "skip-level brief prepared", many: "skip-level briefs prepared", assumption: "preparing a skip-level conversation from a joiner's data, with questions" },
  cohort_grouping: { one: "cohort question set grouped", many: "cohort question sets grouped", assumption: "grouping a cohort's questions for the CEO into themes" },
  hrms_event: { one: "new hire set up from the HRMS", many: "new hires set up from the HRMS", assumption: "setting up a new hire from the HRMS: joiner, plan, pack and meetings" },
  overview: { one: "business-overview summary or check written", many: "business-overview summaries or checks written", assumption: "writing the business overview's 2-minute summary or its knowledge check" },
};
export const extraAssumptions = () => EXTRA_KINDS.map((k) => `${EXTRA_LABEL[k].assumption}: ${EXTRA_MINUTES[k]} min`);
/** Pre-joining pack drafts counted on the card (src/lib/prejoinPack.ts). */
export const PACK_WORK = ["welcome_email", "manager_brief", "success_measures", "kra"] as const;

/** Who made a decision: a person, or the agents / system. */
export const isPersonActor = (actor: string) => !!actor && actor !== "system" && !actor.startsWith("agent:");
/** Events that are a person's yes to an agent proposal (the Autopilot ones are made by "agent:autopilot"). */
export const APPROVAL_ACTIONS = new Set(["nudge.sent_simulated", "nudge.plan_change_approved", "nudge.learning_accepted", "nudge.exit_action_approved", "draft.sent_simulated", "draft.approved"]);
const APPROVAL_ENTITIES = new Set(["nudge", "ai_draft"]);

export interface WorkInput {
  /** The demo's "today" (app clock). */
  today: string;
  /** The real date: rows stamped only with the real time (Ask Pravah calls, new scenarios) use this window. */
  realToday: string;
  viewerId: string;
  nudges: { kind: string; created_on?: string | null; created_at: string }[];
  events: { actor: string; action: string; entity: string; entity_id: string; on_date?: string | null; at: string; after: unknown }[];
  quizAttempts: { on_date: string; submitted_at: string | null }[];
  anonQuestions: { status: string; created_at: string }[];
  /** AI audit rows. One Ask Pravah answer can take several calls (tool steps, retries), and setup scripts run as
   *  "system": an answer counts once per question text per day, asked by a person, with a reply. */
  aiCalls: { feature: string; outcome: string; at: string; actor_role?: string; input_preview?: string | null; output_preview?: string | null }[];
  /** Scenario rows written by the AI after the seed (seed-bank rows are left out by the caller). */
  scenarios: { created_at: string }[];
  /** run_end messages by run id: the health band of each joiner the run looked at. */
  runBands: Record<string, Record<string, { band: string }>>;
  /** Pre-joining pack drafts (real time; the seeded ones are left out). Optional for older callers. */
  drafts?: { kind: string; created_at: string; seeded?: boolean }[];
  /** Past-cohort learning: mentor suggestions and open readiness assessments now (src/lib/pastCohort.ts learningWork),
   *  and saved learning plans (real time). Optional for older callers. */
  learning?: { mentorSuggestions: number; readinessAssessments: number; plans: { created_at: string }[] };
  /** Outcome-learning reward events (demo days). Optional for older callers. */
  rewards?: { kind: string; reward: number; on_date: string }[];
  /** Prompt 6 work (optional for older callers): briefs (demo days), HRMS events and overview summaries / question sets (real time). */
  extras?: { briefs: { kind: string; on_date: string }[]; hrms: { status: string; created_at: string }[]; overview: { created_at: string }[] };
}

export interface WorkSummary {
  from: string;
  to: string;
  counts: Record<WorkKind, number>;
  /** Outcome-learning updates in the window (beside `counts`; their minutes are in `minutes`). */
  learningUpdates: number;
  /** Prompt 6 work in the window (beside `counts`; their minutes are in `minutes`). */
  extras: Record<ExtraKind, number>;
  minutes: number;
  /** minutes ÷ 60, one decimal. */
  hours: number;
  /** People's approvals in the window: the viewer's, and everyone else's. */
  approvedByYou: number;
  approvedByOthers: number;
}

const day = (s: string | null | undefined) => (s ? String(s).slice(0, 10) : "");

export function summariseWork(input: WorkInput): WorkSummary {
  const from = addDays(input.today, -(WORK_WINDOW_DAYS - 1));
  const realFrom = addDays(input.realToday, -(WORK_WINDOW_DAYS - 1));
  const inDemo = (d: string) => !!d && d >= from && d <= input.today;
  const inReal = (d: string) => !!d && d >= realFrom && d <= input.realToday;
  const evDay = (e: WorkInput["events"][number]) => day(e.on_date) || day(e.at);

  const proposed = (kind: string) => input.nudges.filter((n) => n.kind === kind && inDemo(day(n.created_on) || day(n.created_at))).length;
  const runs = input.events.filter((e) => e.action === "agents.run" && inDemo(evDay(e)));
  const flagged = new Set<string>();
  for (const r of runs) for (const [id, b] of Object.entries(input.runBands[r.entity_id] ?? {})) if (b.band !== "on_track") flagged.add(id);

  const counts: Record<WorkKind, number> = {
    reminder: proposed("reminder"),
    plan_change: proposed("plan_change"),
    knowledge_check: input.quizAttempts.filter((a) => a.submitted_at && inDemo(day(a.on_date))).length,
    scenario: input.scenarios.filter((s) => inReal(day(s.created_at))).length,
    question: askPravahAnswers(input.aiCalls, inReal) + input.anonQuestions.filter((q) => q.status === "ai_answered" && inDemo(day(q.created_at))).length,
    reschedule: proposed("reschedule"),
    risk_flag: flagged.size,
    auto_approved: input.events.filter((e) => (e.action === "nudge.auto_approved" || e.action === "draft.auto_approved") && inDemo(evDay(e))).length,
    // Drafts carry only the real time (like scenarios): the last 7 real days. One per joiner and kind (a rewrite isn't counted again).
    ...(Object.fromEntries(PACK_WORK.map((k) => [k, (input.drafts ?? []).filter((d) => d.kind === k && !d.seeded && inReal(day(d.created_at))).length])) as Record<(typeof PACK_WORK)[number], number>),
    mentor_suggestion: input.learning?.mentorSuggestions ?? 0,
    learning_plan: (input.learning?.plans ?? []).filter((p) => inReal(day(p.created_at))).length,
    readiness: input.learning?.readinessAssessments ?? 0,
  };
  const learningUpdates = (input.rewards ?? []).filter((r) => r.kind === "reward" && r.reward !== 0 && inDemo(day(r.on_date))).length;
  const x = input.extras;
  const briefs = (kind: string) => (x?.briefs ?? []).filter((b) => b.kind === kind && inDemo(day(b.on_date))).length;
  const extras: Record<ExtraKind, number> = {
    morning_brief: briefs("morning"),
    skip_level_brief: briefs("skip_level"),
    cohort_grouping: briefs("cohort_themes"),
    hrms_event: (x?.hrms ?? []).filter((h) => h.status === "done" && inReal(day(h.created_at))).length,
    overview: (x?.overview ?? []).filter((o) => inReal(day(o.created_at))).length,
  };
  const minutes = WORK_ORDER.reduce((m, k) => m + counts[k] * MINUTES_PER_TASK[k], 0) + learningUpdates * LEARNING_UPDATE_MINUTES + EXTRA_KINDS.reduce((m, k) => m + extras[k] * EXTRA_MINUTES[k], 0);
  const approvals = input.events.filter((e) => APPROVAL_ENTITIES.has(e.entity) && APPROVAL_ACTIONS.has(e.action) && isPersonActor(e.actor) && inDemo(evDay(e)));
  const byYou = approvals.filter((e) => e.actor === input.viewerId).length;
  return { from, to: input.today, counts, learningUpdates, extras, minutes, hours: hoursOf(minutes), approvedByYou: byYou, approvedByOthers: approvals.length - byYou };
}

/** Distinct Ask Pravah questions answered for a person (not setup scripts), once per question text per day. */
function askPravahAnswers(calls: WorkInput["aiCalls"], inWindow: (d: string) => boolean): number {
  const seen = new Set<string>();
  for (const c of calls) if (c.feature === "assistant" && c.outcome === "ok" && c.actor_role !== "system" && c.output_preview && inWindow(day(c.at))) seen.add(`${day(c.at)}|${c.input_preview ?? ""}`);
  return seen.size;
}

/** Minutes → hours, one decimal (125 → 2.1). */
export const hoursOf = (minutes: number) => Math.round((minutes / 60) * 10) / 10;

/** The assumptions, one line each, for the info tooltip. */
export const workAssumptions = (): string[] => WORK_ORDER.map((k) => `${WORK_LABEL[k].assumption}: ${MINUTES_PER_TASK[k]} min`);

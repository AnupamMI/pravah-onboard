// "What Pravah's AI does" — one line per activity of AceVector's reference plan, and whether it works today.
// The journey table shows a row's line only when `live` is true; set a row live only when the code behind it ships.
// Each live row names where it happens, so a reviewer can check it (src/lib/planAi.test.ts checks the keys).
import type { ActivityKey } from "@/data/plan";

export interface PlanAi {
  /** What the AI / the agents do for this activity (short, for the table). */
  ai: string;
  /** True only for what already works today. */
  live: boolean;
  /** Where it happens (for reviewers; not shown). */
  where?: string;
}

export const PLAN_AI: Record<ActivityKey, PlanAi> = {
  // ---- Pre-onboarding
  joining_docs: { ai: "Spots missing documents and drafts a reminder; HR approves", live: true, where: "agentRules.ts prejoin:* reminders" },
  welcome_email: { ai: "Drafts your welcome email from your Day-1 plan: time, venue, documents, your manager and buddy; HR approves (or Autopilot sends it)", live: true, where: "prejoinPack.ts welcome_email + server/prejoinPack.ts" },
  manager_brief: { ai: "Writes your manager a one-page brief: your first week, first projects to prepare, what to watch for", live: true, where: "prejoinPack.ts manager_brief" },
  success_measures: { ai: "Drafts 30/60/90-day success measures for your role for your manager to edit and approve, then compares them with your expectations", live: true, where: "prejoinPack.ts success_measures + expectations.ts" },
  mgr_buddy_calls: { ai: "Proposes call times that suit your manager, buddy and you; booked once your manager approves", live: true, where: "prejoinPack.ts proposeCalls (meetings engine)" },
  readiness: { ai: "Drafts the IT readiness reminder 5 days before Day 1 (laptop, access, seat, kit) and reminds the owner if anything slips", live: true, where: "prejoinPack.ts it_readiness + overdue reminders (agentRules.ts)" },
  // ---- Onboarding
  // Not live: there is no payroll or benefits policy document in the store yet, so Ask Pravah can't answer from one.
  welcome_essentials: { ai: "Answers payroll and benefits questions from the policies", live: false },
  business_orientation: { ai: "Writes and marks a knowledge check, with practice scenarios, from the policies", live: true, where: "quiz.ts + scenarios.ts (verify quiz_ack)" },
  // Not live: Ask Pravah answers access questions from the IT guide, but raising a ticket needs an IT helpdesk integration.
  workspace_setup: { ai: "Walks you through access issues and raises the right ticket", live: false },
  buddy_lunch: { ai: "Puts the lunch on the calendar and proposes a new time if it's missed", live: true, where: "meetings.ts seed + agents/meetings.ts reschedules" },
  support_directory: { ai: "Ask Pravah answers “who do I contact for…?” from the directory", live: true, where: "assistant document search over doc_support" },
  posh_pii: { ai: "Knowledge check with scenarios; overdue compliance is escalated to HR", live: true, where: "quiz.ts + scenarios.ts; agentRules.ts compliance_escalation" },
  job_training: { ai: "Builds your role's learning plan (topics, order, a resource each, a short check) from the approved learning path, checked by a second model; plus the knowledge check", live: true, where: "learningPlan.ts + server/pastCohort.ts generateLearningPlan; quiz.ts" },
  kra: { ai: "Drafts 3–5 KRAs from the approved success measures; your manager approves, you confirm; books the goals conversation", live: true, where: "prejoinPack.ts kra + meetings.ts KRA 1:1" },
  role_shadowing: { ai: "Suggests a mentor in your role who onboarded well and opted in, and a practice checklist from what worked for past joiners; your manager books the session", live: true, where: "pastCohort.ts suggestMentors + practiceChecklist; server/pastCohort.ts bookShadowing" },
  functional_overview: { ai: "Summarises how the business and products fit together in a 2-minute read, checked by a second model, then a knowledge check; passing it verifies the activity", live: true, where: "server/businessOverview.ts (doc_business, doc_summaries, quiz pipeline)" },
  cohort_ceo: { ai: "Collects your cohort's questions for the CEO anonymously and groups them into themes with counts, never names", live: true, where: "cohort.ts + server/cohort.ts" },
  go_live: { ai: "Estimates your readiness at Day 30 from the evidence, against successful past joiners; your manager approves go-live or extends it", live: true, where: "pastCohort.ts goLiveReadiness; server/pastCohort.ts decideGoLive" },
  // ---- Post-onboarding
  survey30: { ai: "Reads your answers: low scores and role gaps feed your recommendations and your manager's follow-up", live: true, where: "health.ts, recommend.ts, agentRules.ts expectations_gap, agents/insight.ts" },
  skip_level: { ai: "Prepares a one-page brief and 4–5 questions on role and growth for your skip-level manager (only they and HR see it)", live: true, where: "briefs.ts skipLevelBrief + server/briefs.ts" },
  milestone90: { ai: "Drafts the 90-day review pack from your data", live: true, where: "review.ts + server/review (review pack)" },
  survey90: { ai: "Reads your answers into the 90-day review and the health score", live: true, where: "review.ts, health.ts" },
};

/** The line to show for an activity, or null while it isn't live. */
export const aiLine = (key: string): string | null => {
  const a = (PLAN_AI as Record<string, PlanAi>)[key];
  return a?.live ? a.ai : null;
};
export const liveAiKeys = (): ActivityKey[] => (Object.keys(PLAN_AI) as ActivityKey[]).filter((k) => PLAN_AI[k].live);

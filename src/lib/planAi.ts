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
  welcome_email: { ai: "Drafts your welcome email from your Day-1 plan", live: false },
  manager_brief: { ai: "Suggests first projects from the role and the team's plan", live: false },
  success_measures: { ai: "Compares your expectations with your manager's success measures", live: true, where: "expectations.ts + server/expectations.ts" },
  mgr_buddy_calls: { ai: "Finds a time that suits your manager, buddy and you", live: false },
  readiness: { ai: "Checks laptop, access and seat before Day 1 and reminds the owner if anything slips", live: true, where: "Day1Readiness + overdue reminders (agentRules.ts)" },
  // ---- Onboarding
  welcome_essentials: { ai: "Answers payroll and benefits questions from the policies", live: false },
  business_orientation: { ai: "Writes and marks a knowledge check, with practice scenarios, from the policies", live: true, where: "quiz.ts + scenarios.ts (verify quiz_ack)" },
  workspace_setup: { ai: "Walks you through access issues and raises the right ticket", live: false },
  buddy_lunch: { ai: "Puts the lunch on the calendar and proposes a new time if it's missed", live: true, where: "meetings.ts seed + agents/meetings.ts reschedules" },
  support_directory: { ai: "Ask Pravah answers “who do I contact for…?” from the directory", live: true, where: "assistant document search over doc_support" },
  posh_pii: { ai: "Knowledge check with scenarios; overdue compliance is escalated to HR", live: true, where: "quiz.ts + scenarios.ts; agentRules.ts compliance_escalation" },
  job_training: { ai: "A knowledge check from your department's learning path", live: true, where: "plan.ts department overrides (verify quiz) + quiz.ts" },
  kra: { ai: "Books the goals conversation and reminds your manager if it slips", live: true, where: "meetings.ts KRA 1:1 + overdue reminders + expectations gap 1:1" },
  role_shadowing: { ai: "Suggests what to practise next from your feedback", live: false },
  functional_overview: { ai: "Summarises how the functions fit together, from the documents", live: false },
  cohort_ceo: { ai: "Collects your cohort's questions for the CEO, anonymously", live: false },
  go_live: { ai: "Checks your readiness to work independently and drafts the certificate", live: false },
  // ---- Post-onboarding
  survey30: { ai: "Reads your answers: low scores and role gaps feed your recommendations and your manager's follow-up", live: true, where: "health.ts, recommend.ts, agentRules.ts expectations_gap, agents/insight.ts" },
  skip_level: { ai: "Prepares talking points for both sides", live: false },
  milestone90: { ai: "Drafts the 90-day review pack from your data", live: true, where: "review.ts + server/review (review pack)" },
  survey90: { ai: "Reads your answers into the 90-day review and the health score", live: true, where: "review.ts, health.ts" },
};

/** The line to show for an activity, or null while it isn't live. */
export const aiLine = (key: string): string | null => {
  const a = (PLAN_AI as Record<string, PlanAi>)[key];
  return a?.live ? a.ai : null;
};
export const liveAiKeys = (): ActivityKey[] => (Object.keys(PLAN_AI) as ActivityKey[]).filter((k) => PLAN_AI[k].live);

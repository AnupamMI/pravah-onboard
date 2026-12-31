// Autopilot: when HR switches it on, the agents approve LOW-RISK proposals themselves, through the same approval code as
// a person's click (src/lib/server/approvals.ts), as "agent:autopilot". Everything that affects someone's job waits for
// a person. Rules decide what is low risk — here, in one table — never the LLM. An unknown kind or reason is never
// auto-approved. Off by default, and the nightly reset turns it off again.
import type { DraftKind } from "./prejoinPack";
import type { Nudge } from "./types";

/** The actor written on everything Autopilot approves (decided_by, events). */
export const AUTOPILOT_ACTOR = "agent:autopilot";
export const AUTOPILOT_NAME = "Autopilot";

export type AutopilotClass = { auto: boolean; rule: string };
type Classified = Pick<Nudge, "kind" | "reason" | "recipient_role" | "recipient_id" | "employee_id">;

/** One line per proposal type the agents create: what it is, and whether Autopilot may approve it. Shown in the docs
 *  and checked by tests (every type the agents can make is listed). */
export const AUTOPILOT_TABLE: { kind: Nudge["kind"]; reason: string; what: string; auto: "low risk" | "low risk if to the joiner" | "low risk if to the buddy" | "always a person"; why: string }[] = [
  { kind: "reminder", reason: "overdue:<who>", what: "Overdue tasks — reminder to whoever owns them", auto: "low risk if to the joiner", why: "A reminder to the joiner about their own tasks. To a manager, buddy, IT or HR it's a message to someone else: a person decides." },
  { kind: "reminder", reason: "policy_ack", what: "Policy not acknowledged — reminder to the joiner", auto: "low risk if to the joiner", why: "A reminder to the joiner themselves." },
  { kind: "reminder", reason: "prejoin:<who>", what: "Pre-joining items not done — reminder to their owner", auto: "low risk if to the joiner", why: "These go to IT, the manager or HR in practice: a person decides." },
  { kind: "reminder", reason: "arrival_help", what: "Settling-in check-in from the buddy", auto: "low risk if to the buddy", why: "A buddy check-in suggestion. With no buddy it goes to HR: a person decides." },
  { kind: "reminder", reason: "manager_feedback", what: "No manager note yet — reminder to the manager", auto: "always a person", why: "A message to a manager." },
  { kind: "reminder", reason: "milestone_prep", what: "Milestone not prepared — reminder to the manager", auto: "always a person", why: "A message to a manager." },
  { kind: "reminder", reason: "expectations_gap", what: "Clarify role expectations — reminder to the manager", auto: "always a person", why: "A message to a manager about the joiner." },
  { kind: "reminder", reason: "pod_lunch:<pod>", what: "Pod lunch reward — to HR", auto: "always a person", why: "A message to HR (and a spend)." },
  { kind: "reminder", reason: "exit:*", what: "Exit follow-ups — IT, buddy, manager", auto: "always a person", why: "Exits always wait for a person." },
  { kind: "escalation", reason: "compliance_escalation", what: "Mandatory / compliance items late — escalation to HR", auto: "always a person", why: "Escalates to HR (POSH / compliance)." },
  { kind: "plan_change", reason: "adaptive_journey", what: "Adaptive journey — adds a buddy check-in, may move a task", auto: "always a person", why: "Changes someone's plan and gives the buddy a task; it can move a deadline." },
  { kind: "plan_change", reason: "relocation_call", what: "Relocation — adds a pre-joining call to the buddy's tasks", auto: "always a person", why: "Changes the buddy's plan, not only the joiner's." },
  { kind: "reschedule", reason: "reschedule:<meeting>", what: "Missed or postponed meeting — new time + notices", auto: "always a person", why: "Moves other people's calendars." },
  { kind: "exit_action", reason: "exit:pod_seat", what: "Release a leaver's pod seat", auto: "always a person", why: "Part of an exit." },
  { kind: "learning", reason: "exit_learning:<theme>", what: "\"For future joiners\" from exit surveys — to HR", auto: "always a person", why: "Goes to HR's action list." },
];

const toJoiner = (n: Classified) => n.recipient_role === "joiner" && n.recipient_id === n.employee_id;

/** May Autopilot approve this proposal? Pure rules on kind, reason and recipient; anything not listed → a person. */
export function autopilotClass(n: Classified): AutopilotClass {
  if (n.kind !== "reminder") {
    const why: Record<string, string> = {
      escalation: "Escalations to HR always wait for a person",
      plan_change: "Plan changes always wait for a person",
      reschedule: "Moving a meeting changes other people's calendars",
      exit_action: "Exits always wait for a person",
      learning: "Suggestions for HR's action list wait for a person",
    };
    return { auto: false, rule: why[n.kind] ?? "Unknown kind — a person decides" };
  }
  const r = n.reason;
  if (r.startsWith("overdue:") || r === "policy_ack" || r.startsWith("prejoin:"))
    return toJoiner(n) ? { auto: true, rule: "A reminder to the joiner about their own tasks" } : { auto: false, rule: "A message to someone other than the joiner" };
  if (r === "arrival_help") return n.recipient_role === "buddy" ? { auto: true, rule: "A buddy check-in suggestion" } : { auto: false, rule: "Goes to HR" };
  if (r === "manager_feedback" || r === "milestone_prep" || r === "expectations_gap") return { auto: false, rule: "A message to a manager" };
  if (r.startsWith("exit:")) return { auto: false, rule: "Exits always wait for a person" };
  if (r.startsWith("pod_lunch:")) return { auto: false, rule: "A message to HR" };
  return { auto: false, rule: "Unknown type — a person decides" };
}

/** The pre-joining pack's drafts (src/lib/prejoinPack.ts): only the welcome email to the joiner is low risk. */
export const AUTOPILOT_DRAFTS: { kind: DraftKind; what: string; auto: "low risk" | "always a person"; why: string }[] = [
  { kind: "welcome_email", what: "Welcome email to the new joiner (their Day-1 plan)", auto: "low risk", why: "A welcome to the joiner, written from their own plan data and checked: no invented names, dates or times." },
  { kind: "manager_brief", what: "Manager brief — to the manager", auto: "always a person", why: "A message to a manager." },
  { kind: "success_measures", what: "Success measures (30/60/90)", auto: "always a person", why: "Defines what's expected of someone: the manager edits and approves." },
  { kind: "kra", what: "KRA draft", auto: "always a person", why: "Someone's goals: the manager approves, then the joiner confirms." },
  { kind: "calls", what: "Manager & buddy calls — proposed slots", auto: "always a person", why: "Books time on other people's calendars." },
  { kind: "it_readiness", what: "IT readiness reminder — to the IT desk", auto: "always a person", why: "A message to another team." },
];

/** May Autopilot approve (and "send") this draft? Only an untouched welcome email; anything else → a person. */
export function draftAutopilotClass(d: { kind: string; status: string }): AutopilotClass {
  if (d.kind !== "welcome_email") return { auto: false, rule: AUTOPILOT_DRAFTS.find((r) => r.kind === d.kind)?.why ?? "Unknown draft — a person decides" };
  if (d.status !== "draft") return { auto: false, rule: d.status === "edited" ? "A person edited it: a person sends it" : "Already decided" };
  return { auto: true, rule: "A welcome email to the joiner" };
}

export const isAutoApproved = (n: Pick<Nudge, "decided_by" | "status">) => n.decided_by === AUTOPILOT_ACTOR && n.status !== "proposed";
/** Closed by the agents themselves (the Coordinator's "no longer applies"), not decided — Autopilot's approvals count as decisions. */
export const closedByAgents = (n: Pick<Nudge, "decided_by">) => !!n.decided_by?.startsWith("agent:") && n.decided_by !== AUTOPILOT_ACTOR;

/** The one-line explanation next to the switch. */
export const AUTOPILOT_COVERS = "Reminders to joiners about their own tasks, buddy check-in suggestions, and welcome emails to new joiners.";
export const AUTOPILOT_NEVER = "Escalations, POSH / compliance, messages to managers or HR, plan changes, meeting moves, exits, manager briefs, success measures, KRAs and IT reminders always wait for a person.";

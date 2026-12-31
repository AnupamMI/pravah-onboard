// Rules the agents follow. Pure functions: a snapshot in, PROPOSALS out. Nothing here writes anything,
// sends anything or changes a plan — a human approves every proposal first.
//
// | Rule                                              | Proposal                              | To            |
// |---------------------------------------------------|---------------------------------------|---------------|
// | Task overdue                                      | reminder (grouped per recipient)      | task owner    |
// | Mandatory/compliance overdue > 3 days             | escalation                            | HR            |
// | Manager feedback missing after Day 21             | reminder                              | manager       |
// | Milestone within 7 days, not prepared             | reminder                              | manager       |
// | 3 days before Day 0, readiness tasks open         | reminder (pre-joining check)          | IT / HR / mgr |
// | Day-30 survey ≤ 2, or mandatory overdue > 7 days  | plan change (adaptive journey)        | manager/HR    |
// | Expectation check says "gap"                      | reminder: clarify in the next 1:1     | manager       |
// | A pod finished Days 1–30 together                 | reminder: pod lunch reward            | HR            |
//
// Tone: friendly for the joiner, direct for manager/buddy, formal for HR/IT.
import { addDays, diffDays, formatDate, journeyDay } from "./dates";
import { alignment } from "./expectations";
import { HEALTH } from "./health";
import { loggedMilestones, podsOf, POD_PHASE_LABEL } from "./pods";
import { daysOverdue, isOverdue } from "./rules";
import type { Employee, NudgeKind, NudgeSignal, OwnerRole, PlanChange, Snapshot, Task } from "./types";
import { currentPhase } from "./views";
import { ACK, ackOf } from "./policyAcks";

export const AGENT_RULES = {
  /** Mandatory/compliance overdue by MORE than this many days → escalation to HR. */
  ESCALATION_DAYS: 3,
  /** Adaptive journey: Day-30 survey rating at or below this… */
  ADAPT_SURVEY_MAX: 2,
  /** …or a mandatory/compliance task overdue by more than this many days. */
  ADAPT_MANDATORY_DAYS: 7,
  /** Milestone reminder window. */
  MILESTONE_DAYS: 7,
  /** Pre-joining check runs this many days (or fewer) before Day 0. */
  PREJOIN_DAYS: 3,
  PREJOIN_TASKS: ["readiness", "welcome_email", "manager_brief", "success_measures"],
  /** The buddy check-in added by the Journey agent is due this many days from today. */
  BUDDY_CHECKIN_DUE_DAYS: 3,
  /** After a proposal is sent or dismissed, the same one isn't proposed again for this many (simulated) days. */
  REPROPOSE_COOLDOWN_DAYS: 7,
  /** Hard cap on agent_messages per run. */
  MAX_MESSAGES: 20,
  /** A run whose results conflict with a newer change (a person decided a proposal meanwhile) re-plans this many times in all. */
  WRITE_ATTEMPTS: 3,
  /** Triage-agent lines per run (anonymous-question decisions, grouped); the rest are summarised in one line. */
  TRIAGE_LINES: 4,
} as const;

type Tone = "friendly" | "direct" | "formal";
const toneFor = (role: OwnerRole): Tone => (role === "joiner" ? "friendly" : role === "manager" || role === "buddy" ? "direct" : "formal");

export type AgentName = "coordinator" | "journey" | "nudge" | "risk" | "insight" | "triage";

export interface Candidate {
  agent: Extract<AgentName, "nudge" | "journey" | "insight">;
  kind: NudgeKind;
  employee_id: string;
  task_id: string | null;
  reason: string;
  recipient_role: OwnerRole;
  recipient_id: string | null;
  recipient_name: string;
  /** One plain-English line for the card and the agent board. */
  summary: string;
  signals: NudgeSignal[];
  trigger: string;
  /** Facts the LLM may use when wording the draft (data, not instructions). */
  facts: string[];
  tone: Tone;
  template: string;
  proposed_changes: PlanChange[] | null;
  /** Optional custom agent-board line (default: the summary). */
  boardLine?: string;
}

export const proposalKey = (c: { employee_id: string; task_id: string | null; reason: string }) => `${c.employee_id}|${c.task_id ?? ""}|${c.reason}`;
const taskKey = (t: Pick<Task, "id">) => t.id.split("__")[1] ?? t.id;
const first = (name: string) => name.split(" ")[0];
export const daysLate = (n: number) => `${n} day${n === 1 ? "" : "s"} late`;
const quoteTask = (t: Task, today: string) => `“${t.title}”${isOverdue(t, today) ? ` (${daysLate(daysOverdue(t, today))})` : ` (due ${formatDate(t.due_date)})`}`;
const listOf = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
const lateSignal = (t: Task, today: string): NudgeSignal => ({ label: t.title, value: daysOverdue(t, today), unit: "days late" });
const isCritical = (t: Task) => t.mandatory || t.tags.includes("compliance");

interface Recipient {
  role: OwnerRole;
  id: string | null;
  name: string;
}

function recipientOf(snap: Snapshot, t: Task, joiner: Employee): Recipient {
  if (t.owner_role === "it") return { role: "it", id: null, name: "IT Helpdesk" };
  if (t.owner_role === "joiner") return { role: "joiner", id: joiner.id, name: joiner.name };
  const p = snap.employees.find((e) => e.id === t.owner_id);
  return { role: t.owner_role, id: p?.id ?? null, name: p?.name ?? t.owner_role.toUpperCase() };
}

const hrPerson = (snap: Snapshot): Recipient => {
  const hr = snap.employees.find((e) => e.role === "hr");
  return { role: "hr", id: hr?.id ?? null, name: hr?.name ?? "HR" };
};

// ------------------------------------------------------------------ templates (used when the LLM is off or fails)
function reminderTemplate(tone: Tone, to: Recipient, joiner: Employee, items: string[], today: string): string {
  const things = listOf(items);
  const many = items.length > 1;
  if (tone === "friendly")
    return `Hi ${first(to.name)}, a friendly reminder from your onboarding plan: ${things} ${many ? "are" : "is"} still open. Could you take care of ${many ? "them" : "it"} this week? If anything is blocking you, reply and we'll sort it out together.`;
  if (tone === "direct")
    return `${first(to.name)}, ${items.length} onboarding item${many ? "s" : ""} for ${first(joiner.name)} ${many ? "are" : "is"} overdue: ${things}. Please complete or re-plan ${many ? "them" : "it"} by ${formatDate(addDays(today, 2))}.`;
  return `Dear ${to.name}, the following onboarding item${many ? "s" : ""} for ${joiner.name} ${many ? "are" : "is"} overdue: ${things}. Kindly action ${many ? "them" : "it"} or advise a new date.`;
}

// ------------------------------------------------------------------ Nudge agent rules
export function nudgeCandidates(snap: Snapshot, joiner: Employee): Candidate[] {
  const today = snap.today;
  const tasks = snap.tasks.filter((t) => t.employee_id === joiner.id);
  const out: Candidate[] = [];
  const day = joiner.joining_date ? journeyDay(joiner.joining_date, today) : 0;
  const manager = snap.employees.find((e) => e.id === joiner.manager_id);

  // 1. Overdue tasks → one reminder per recipient, listing their overdue items (most late first).
  // In the pre-joining window the readiness check owns those tasks — don't nudge them twice.
  const prejoinActive = prejoinCandidates(snap, joiner).length > 0;
  const overdue = tasks
    .filter((t) => isOverdue(t, today) && !(prejoinActive && (AGENT_RULES.PREJOIN_TASKS as readonly string[]).includes(taskKey(t))))
    .sort((a, b) => daysOverdue(b, today) - daysOverdue(a, today));
  const byRecipient = new Map<string, { to: Recipient; tasks: Task[] }>();
  for (const t of overdue) {
    const to = recipientOf(snap, t, joiner);
    const k = to.id ?? to.role;
    byRecipient.set(k, { to, tasks: [...(byRecipient.get(k)?.tasks ?? []), t] });
  }
  for (const [k, { to, tasks: list }] of byRecipient) {
    const tone = toneFor(to.role);
    const items = list.slice(0, 4).map((t) => quoteTask(t, today));
    out.push({
      agent: "nudge",
      kind: "reminder",
      employee_id: joiner.id,
      task_id: null,
      reason: `overdue:${k}`,
      recipient_role: to.role,
      recipient_id: to.id,
      recipient_name: to.name,
      summary: `${list[0].title} for ${first(joiner.name)} is ${daysLate(daysOverdue(list[0], today))}${list.length > 1 ? ` (+${list.length - 1} more)` : ""} — reminder to ${to.role === "joiner" ? first(joiner.name) : to.name}`,
      signals: list.slice(0, 5).map((t) => lateSignal(t, today)),
      trigger: "Overdue tasks",
      facts: list.slice(0, 4).map((t) => `${t.title}: due ${formatDate(t.due_date)}, ${daysLate(daysOverdue(t, today))}${isCritical(t) ? ", mandatory" : ""}`),
      tone,
      template: reminderTemplate(tone, to, joiner, items, today),
      proposed_changes: null,
    });
  }

  // 1b. A policy re-acknowledgement open ACK.REMIND_AFTER_DAYS or more (and not overdue yet — then rule 1 covers it):
  //     a friendly reminder to the joiner, drafted for approval like every other proposal.
  for (const t of tasks.filter((t) => ackOf(t) && t.status !== "completed" && t.status !== "not_needed" && !isOverdue(t, today) && diffDays(t.start_date, today) >= ACK.REMIND_AFTER_DAYS)) {
    const days = diffDays(t.start_date, today);
    const what = t.title.replace(/^Acknowledge /, "");
    out.push({
      agent: "nudge",
      kind: "reminder",
      employee_id: joiner.id,
      task_id: t.id,
      reason: "policy_ack",
      recipient_role: "joiner",
      recipient_id: joiner.id,
      recipient_name: joiner.name,
      summary: `${what} not acknowledged yet (${days} days) — reminder to ${first(joiner.name)}`,
      signals: [{ label: "Acknowledgement open", value: days, unit: "days" }],
      trigger: "Policy acknowledgement missing",
      facts: [`${t.title}: open since ${formatDate(t.start_date)}, due ${formatDate(t.due_date)}`],
      tone: toneFor("joiner"),
      template: `Hi ${first(joiner.name)}, a new version of ${what} was published on ${formatDate(t.start_date)}. Please read what changed and press “I acknowledge” on your plan by ${formatDate(t.due_date)}. Thanks!`,
      proposed_changes: null,
    });
  }

  // 2. Mandatory / compliance overdue > ESCALATION_DAYS → escalation to HR (one per joiner).
  const critical = overdue.filter((t) => isCritical(t) && daysOverdue(t, today) > AGENT_RULES.ESCALATION_DAYS);
  if (critical.length) {
    const hr = hrPerson(snap);
    const items = critical.slice(0, 6).map((t) => quoteTask(t, today));
    out.push({
      agent: "nudge",
      kind: "escalation",
      employee_id: joiner.id,
      task_id: null,
      reason: "compliance_escalation",
      recipient_role: "hr",
      recipient_id: hr.id,
      recipient_name: hr.name,
      summary: `${critical.length} mandatory/compliance item${critical.length > 1 ? "s" : ""} for ${first(joiner.name)} more than ${AGENT_RULES.ESCALATION_DAYS} days late — escalation to ${hr.name}`,
      signals: critical.slice(0, 5).map((t) => lateSignal(t, today)),
      trigger: `Compliance overdue > ${AGENT_RULES.ESCALATION_DAYS} days`,
      facts: critical.slice(0, 6).map((t) => `${t.title}: ${daysLate(daysOverdue(t, today))} (owner: ${recipientOf(snap, t, joiner).name})`),
      tone: "formal",
      template: `Dear ${hr.name}, escalating for ${joiner.name} (Day ${day}): ${critical.length} mandatory/compliance item${critical.length > 1 ? "s are" : " is"} more than ${AGENT_RULES.ESCALATION_DAYS} days overdue — ${listOf(items)}. Suggested next step: a 15-minute call with ${first(joiner.name)}${manager ? ` and ${first(manager.name)}` : ""} to agree dates this week.`,
      proposed_changes: null,
    });
  }

  // 3. Manager feedback missing past its due day.
  const hasNote = snap.feedback.some((f) => f.employee_id === joiner.id && f.kind === "manager_note");
  if (manager && day >= HEALTH.MANAGER_FEEDBACK_DUE_DAY && !hasNote) {
    const late = day - HEALTH.MANAGER_FEEDBACK_DUE_DAY;
    out.push({
      agent: "nudge",
      kind: "reminder",
      employee_id: joiner.id,
      task_id: null,
      reason: "manager_feedback",
      recipient_role: "manager",
      recipient_id: manager.id,
      recipient_name: manager.name,
      summary: `No manager note for ${first(joiner.name)} yet (due Day ${HEALTH.MANAGER_FEEDBACK_DUE_DAY}, now Day ${day}) — reminder to ${manager.name}`,
      signals: [{ label: "Days past the Day-21 note", value: late, unit: "days" }],
      trigger: "Manager feedback missing",
      facts: [`${joiner.name} is on Day ${day}`, `Manager note expected by Day ${HEALTH.MANAGER_FEEDBACK_DUE_DAY}`, "None written yet"],
      tone: "direct",
      template: `${first(manager.name)}, ${first(joiner.name)} is on Day ${day} and there's no manager note yet (expected by Day ${HEALTH.MANAGER_FEEDBACK_DUE_DAY}). Two minutes on your dashboard → "Add feedback".`,
      proposed_changes: null,
    });
  }

  // 4. Milestone within MILESTONE_DAYS that isn't prepared (not started, or earlier tasks in its phase still open).
  for (const m of tasks.filter((t) => t.tags.includes("milestone") && t.status !== "completed")) {
    const inDays = diffDays(today, m.due_date);
    if (inDays < 0 || inDays > AGENT_RULES.MILESTONE_DAYS || !manager) continue;
    const prep = tasks.filter((t) => t.id !== m.id && t.phase === m.phase && t.status !== "completed" && t.due_date <= m.due_date);
    if (m.status !== "not_started" && prep.length === 0) continue;
    out.push({
      agent: "nudge",
      kind: "reminder",
      employee_id: joiner.id,
      task_id: m.id,
      reason: "milestone_prep",
      recipient_role: "manager",
      recipient_id: manager.id,
      recipient_name: manager.name,
      summary: `${m.title} for ${first(joiner.name)} is in ${inDays} days and isn't prepared — reminder to ${manager.name}`,
      signals: [{ label: "Days until the milestone", value: inDays, unit: "days" }, ...(prep.length ? [{ label: "Prep tasks still open", value: prep.length, unit: "tasks" }] : [])],
      trigger: `Milestone within ${AGENT_RULES.MILESTONE_DAYS} days`,
      facts: [`${m.title} on ${formatDate(m.due_date)} (in ${inDays} days)`, `Status: ${m.status.replace("_", " ")}`, ...prep.slice(0, 3).map((t) => `Open prep: ${t.title}`)],
      tone: "direct",
      template: `${first(manager.name)}, ${first(joiner.name)}'s ${m.title} is on ${formatDate(m.due_date)} (in ${inDays} days) and isn't prepared yet${prep.length ? ` — ${prep.length} prep task${prep.length > 1 ? "s" : ""} still open` : ""}. Please book the slot and share a short agenda.`,
      proposed_changes: null,
    });
  }

  // 5. Pre-joining check.
  out.push(...prejoinCandidates(snap, joiner));
  return out;
}

/** Plain words for what isn't ready yet. */
function prejoinWhat(tasks: Task[]): string {
  const keys = tasks.map(taskKey);
  const parts: string[] = [];
  if (keys.includes("readiness")) parts.push("laptop & access not ready");
  if (keys.includes("welcome_email")) parts.push("welcome email not sent");
  const rest = tasks.filter((t) => !["readiness", "welcome_email"].includes(taskKey(t))).map((t) => t.title.replace(/ Defined$/, ""));
  if (rest.length) parts.push(`${listOf(rest)} not done`);
  return listOf(parts);
}

/** 3 days (or fewer) before Day 0: readiness, welcome email and manager brief must be done. */
export function prejoinCandidates(snap: Snapshot, joiner: Employee): Candidate[] {
  if (!joiner.joining_date) return [];
  const until = diffDays(snap.today, joiner.joining_date);
  if (until < 1 || until > AGENT_RULES.PREJOIN_DAYS) return [];
  const open = snap.tasks.filter((t) => t.employee_id === joiner.id && (AGENT_RULES.PREJOIN_TASKS as readonly string[]).includes(taskKey(t)) && t.status !== "completed");
  const groups = new Map<string, { to: Recipient; tasks: Task[] }>();
  for (const t of open) {
    const to = recipientOf(snap, t, joiner);
    const k = to.id ?? to.role;
    groups.set(k, { to, tasks: [...(groups.get(k)?.tasks ?? []), t] });
  }
  // IT first (no laptop on Day 1 is the worst miss), then the manager, then HR.
  const ORDER: Record<string, number> = { it: 0, manager: 1, buddy: 2, hr: 3, joiner: 4 };
  return [...groups].sort((a, b) => ORDER[a[1].to.role] - ORDER[b[1].to.role]).map(([k, { to, tasks }]) => {
    const tone = toneFor(to.role);
    const items = tasks.map((t) => `“${t.title}”`);
    return {
      agent: "nudge" as const,
      kind: "reminder" as const,
      employee_id: joiner.id,
      task_id: null,
      reason: `prejoin:${k}`,
      recipient_role: to.role,
      recipient_id: to.id,
      recipient_name: to.name,
      summary: `${joiner.name} joins in ${until} day${until > 1 ? "s" : ""} and ${listOf(tasks.map((t) => t.title))} ${tasks.length > 1 ? "aren't" : "isn't"} done — pre-joining reminder to ${to.name}`,
      boardLine: `${until} day${until > 1 ? "s" : ""} before Day 1 for ${first(joiner.name)}: ${prejoinWhat(tasks)} — drafting reminder to ${to.role === "it" ? "IT" : first(to.name)}`,
      signals: [{ label: "Days until Day 1", value: until, unit: "days" }, ...tasks.map((t) => ({ label: t.title, value: Math.max(0, diffDays(snap.today, t.due_date)), unit: "days left" }))],
      trigger: "Pre-joining readiness check",
      facts: [`${joiner.name} joins on ${formatDate(joiner.joining_date!)} (in ${until} days)`, ...tasks.map((t) => `Not done: ${t.title}, due ${formatDate(t.due_date)}`)],
      tone,
      template:
        tone === "formal"
          ? `Dear ${to.name}, ${joiner.name} joins on ${formatDate(joiner.joining_date!)} (in ${until} days). Still open: ${listOf(items)}. Kindly complete before Day 1 — no one should arrive to a missing laptop.`
          : `${first(to.name)}, ${first(joiner.name)} joins on ${formatDate(joiner.joining_date!)} (in ${until} days) and ${listOf(items)} ${tasks.length > 1 ? "are" : "is"} still open. Please finish before Day 1.`,
      proposed_changes: null,
    };
  });
}

// ------------------------------------------------------------------ Journey agent rules (adaptive journey)
export interface AdaptiveTrigger {
  fires: boolean;
  reasons: string[];
  signals: NudgeSignal[];
}

export function adaptiveTrigger(snap: Snapshot, joiner: Employee): AdaptiveTrigger {
  const today = snap.today;
  // The latest Day-30 answer counts (it can be answered again; earlier answers stay in the history).
  const survey = snap.feedback
    .filter((f) => f.employee_id === joiner.id && f.kind === "day30_survey" && f.rating !== null)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  const worst = snap.tasks
    .filter((t) => t.employee_id === joiner.id && isCritical(t) && isOverdue(t, today))
    .sort((a, b) => daysOverdue(b, today) - daysOverdue(a, today))[0];
  const reasons: string[] = [];
  const signals: NudgeSignal[] = [];
  if (survey && survey.rating! <= AGENT_RULES.ADAPT_SURVEY_MAX) {
    reasons.push(`rated the Day-30 survey ${survey.rating}/5`);
    signals.push({ label: "Day-30 survey rating", value: survey.rating!, unit: "/ 5" });
  }
  if (worst && daysOverdue(worst, today) > AGENT_RULES.ADAPT_MANDATORY_DAYS) {
    reasons.push(`has ${worst.title} ${daysLate(daysOverdue(worst, today))}`);
    signals.push({ label: worst.title, value: daysOverdue(worst, today), unit: "days late" });
  }
  return { fires: reasons.length > 0, reasons, signals };
}

/** The at-risk intervention (outcome learning, src/lib/learning.ts): who the 30-minute session is with. */
export type AtRiskArm = "buddy_checkin" | "manager_1on1" | "refresher_shadowing";

/** For a struggling joiner: (a) a check-in this week — with the buddy by default, or the strategy outcome learning
 *  chose (a manager 1:1, or a refresher / mentor-shadowing session) — (b) Functional Business Overview after POSH & PII. */
export function planChangeCandidate(snap: Snapshot, joiner: Employee, arm: AtRiskArm = "buddy_checkin"): Candidate | null {
  const trig = adaptiveTrigger(snap, joiner);
  if (!trig.fires) return null;
  const today = snap.today;
  const tasks = snap.tasks.filter((t) => t.employee_id === joiner.id);
  if (tasks.some((t) => ["adapt_buddy_checkin", "adapt_manager_checkin", "adapt_refresher"].includes(taskKey(t)))) return null; // already adapted
  const buddyRow = snap.employees.find((e) => e.id === joiner.buddy_id);
  const manager = snap.employees.find((e) => e.id === joiner.manager_id);
  // The session's owner: the buddy (default), the manager (1:1) or the buddy again for refresher / shadowing.
  const buddy = arm === "manager_1on1" ? manager : buddyRow;
  const session =
    arm === "manager_1on1"
      ? { key: "adapt_manager_checkin", title: "Manager 1:1 check-in (30 min)", owner_role: "manager" as const, line: "a 30-minute 1:1 with", purpose: "to unblock open items and reset priorities" }
      : arm === "refresher_shadowing"
        ? { key: "adapt_refresher", title: "Refresher & shadowing session (30 min)", owner_role: "buddy" as const, line: "a 30-minute refresher and shadowing session with", purpose: "to go over the basics again and watch how the work is done" }
        : { key: "adapt_buddy_checkin", title: "Buddy check-in (30 min)", owner_role: "buddy" as const, line: "a 30-minute check-in with", purpose: `to unblock open items and answer "who do I ask?"` };
  const why = `${first(joiner.name)} ${listOf(trig.reasons)}`;
  const changes: Extract<PlanChange, { op: "add" | "reschedule" }>[] = [];
  const day = joiner.joining_date ? journeyDay(joiner.joining_date, today) : 1;
  const phase = currentPhase(day);

  if (buddy) {
    changes.push({
      op: "add",
      task: {
        id: `${joiner.id}__${session.key}`,
        title: session.title,
        phase: phase === "done" || phase === "pre" ? "post" : phase,
        owner_role: session.owner_role,
        owner_id: buddy.id,
        mandatory: false,
        tags: ["people", "adapted"],
        start_date: today,
        due_date: addDays(today, AGENT_RULES.BUDDY_CHECKIN_DUE_DAYS),
      },
      why: `${why}: a short ${arm === "manager_1on1" ? "1:1" : arm === "refresher_shadowing" ? "refresher session" : "check-in"} with ${first(buddy.name)} this week ${session.purpose}`,
    });
  }

  const posh = tasks.find((t) => taskKey(t) === "posh_pii");
  const fbo = tasks.find((t) => taskKey(t) === "functional_overview");
  if (posh && fbo && posh.status !== "completed" && fbo.status !== "completed") {
    const poshBy = addDays(today, AGENT_RULES.BUDDY_CHECKIN_DUE_DAYS); // finish POSH this week
    const start = addDays(poshBy, 1);
    const span = Math.max(5, diffDays(fbo.start_date, fbo.due_date));
    changes.push({
      op: "reschedule",
      task_id: fbo.id,
      title: fbo.title,
      from: { start_date: fbo.start_date, due_date: fbo.due_date },
      to: { start_date: start, due_date: addDays(start, span) },
      why: `${posh.title} is mandatory and still open; Functional Business Overview moves to after it, so ${first(joiner.name)} has one priority at a time`,
    });
  }
  if (!changes.length) return null;

  // The message tells the joiner about the change; the joiner's manager (or HR) approves it.
  const fboChange = changes.find((c) => c.op === "reschedule");
  return {
    agent: "journey",
    kind: "plan_change",
    employee_id: joiner.id,
    task_id: null,
    reason: "adaptive_journey",
    recipient_role: "joiner",
    recipient_id: joiner.id,
    recipient_name: joiner.name,
    summary: `${why} — proposing ${listOf(changes.map((c) => (c.op === "add" ? `a ${c.task.title.toLowerCase()} with ${buddy ? first(buddy.name) : "the buddy"}` : `moving ${c.title} to ${formatDate(c.to.start_date)}`)))}`,
    signals: trig.signals,
    trigger: "Adaptive journey",
    facts: [`${joiner.name}, Day ${day}`, ...trig.reasons.map((r) => `${first(joiner.name)} ${r}`), ...changes.map((c) => (c.op === "add" ? `Add: ${c.task.title}, due ${formatDate(c.task.due_date)}` : `Move: ${c.title} from ${formatDate(c.from.due_date)} to ${formatDate(c.to.due_date)}`))],
    tone: "friendly",
    template: `Hi ${first(joiner.name)}, we've adjusted your plan to make the next weeks easier: ${listOf(
      changes.map((c) => (c.op === "add" ? `${session.line} ${buddy ? first(buddy.name) : "your buddy"} by ${formatDate(c.task.due_date)}` : `${c.title} now starts ${formatDate(c.to.start_date)}, after your POSH & PII training`)),
    )}.${fboChange ? " Please finish POSH & PII first." : ""} Nothing else changes.`,
    proposed_changes: changes,
  };
}

// ------------------------------------------------------------------ Expectation check (Journey agent)

const clip = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** The rules say "gap": propose that the manager clarifies role expectations in the next 1:1 (quotes both sides). */
export function expectationCandidate(snap: Snapshot, joiner: Employee): Candidate | null {
  const a = alignment(snap.feedback, joiner.id, (id) => snap.employees.find((e) => e.id === id)?.name ?? id);
  if (!a || a.status !== "gap") return null;
  const mgr = snap.employees.find((e) => e.id === joiner.manager_id);
  if (!mgr) return null;
  const d = a.differences.find((x) => x.expected && x.measures) ?? a.differences[0];
  const expected = clip(d?.expected || a.expectations.work);
  const measures = clip(d?.measures || a.measures);
  const name = first(joiner.name);
  return {
    agent: "journey",
    kind: "reminder",
    employee_id: joiner.id,
    task_id: null,
    reason: "expectations_gap",
    recipient_role: "manager",
    recipient_id: mgr.id,
    recipient_name: mgr.name,
    summary: `Clarify role expectations with ${name} in your next 1:1 — ${name} expected “${expected}”, success measures say “${measures}”`,
    boardLine: `Expectation check for ${name}: gap between what ${name} expects and the success measures — proposing a 1:1 conversation with ${first(mgr.name)}`,
    signals: [
      { label: "Success-measure terms mentioned", value: Math.round(a.coverage * 100), unit: "%" },
      ...(a.roleMatch !== null ? [{ label: "Role vs expectation (Day 30)", value: a.roleMatch, unit: "/5" }] : []),
    ],
    trigger: "Expectation check: gap",
    facts: [`${name} expected: ${a.expectations.work}`, `${name} would call it success: ${a.expectations.success}`, `${name} is most unsure about: ${a.expectations.unsure}`, `Success measures (${a.measuresBy}): ${a.measures}`, ...a.why],
    tone: "direct",
    template: `${first(mgr.name)}, in your next 1:1 with ${name}, please clarify role expectations. ${name} expected “${expected}”; the success measures say “${measures}”.${a.expectations.unsure ? ` ${name} is most unsure about “${clip(a.expectations.unsure)}”.` : ""} Agree what the first 90 days are really about and update the success measures if needed.`,
    proposed_changes: null,
  };
}

// ------------------------------------------------------------------ Pods (Nudge agent)

/** A pod (2+ members) finished Days 1–30 together → HR may reward it with a pod lunch (SIMULATED, approval needed). */
export function podLunchCandidates(snap: Snapshot, joiners: Employee[]): Candidate[] {
  const scope = new Set(joiners.map((j) => j.id));
  const hr = hrPerson(snap);
  return podsOf(snap.pods ?? [], snap.employees).flatMap((p): Candidate[] => {
    if (p.members.length < 2 || !scope.has(p.members[0].id)) return [];
    const hit = loggedMilestones(snap.events, p.id).find((m) => m.phase === "onboarding");
    if (!hit) return [];
    const names = listOf(p.members.map((m) => first(m.name)));
    return [
      {
        agent: "nudge",
        kind: "reminder",
        employee_id: p.members[0].id,
        task_id: null,
        reason: `pod_lunch:${p.id}`,
        recipient_role: "hr",
        recipient_id: hr.id,
        recipient_name: hr.name,
        summary: `Pod lunch reward for ${p.name} — ${names} completed ${POD_PHASE_LABEL.onboarding} together`,
        boardLine: `${p.name} (${names}) completed ${POD_PHASE_LABEL.onboarding} together — proposing a pod lunch to ${first(hr.name)}`,
        signals: [{ label: "Pod members", value: p.members.length, unit: "people" }],
        trigger: "Pod milestone",
        facts: [`${p.name}: ${p.members.map((m) => `${m.name} (${m.department})`).join(", ")}`, `Completed ${POD_PHASE_LABEL.onboarding} together on ${formatDate(hit.on)}`],
        tone: "formal",
        template: `Dear ${hr.name}, ${p.name} — ${names} — completed ${POD_PHASE_LABEL.onboarding} together on ${formatDate(hit.on)}. Suggest booking a pod lunch this week to celebrate (a demo — nothing is really booked). It's a shared milestone: no individual comparison.`,
        proposed_changes: null,
      },
    ];
  });
}

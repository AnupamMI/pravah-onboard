// Outcome learning (server): records each strategy the agents chose (reward 0 while pending) and the result as a
// reward event — a task done within 3 working days, the next pulse up, the meeting held (+1); ignored past 3 working
// days, the pulse down, a person rejecting or undoing the proposal (−1). One reward per choice: the first result
// counts. The stats the agents choose by = the fictional earlier cohort's history + these live events. Every hook is
// best-effort: learning never blocks the action that triggered it. No LLM anywhere here.
import "server-only";
import { alternativesOf, ARM_LABEL, COUNTS_NOTE, choiceLine, DECISION_ORDER, decisionReward, EARLY_SIGNAL, EXPLORE, historyCases, learningStats, liveCases, MIN_CASES, NO_EXPERIMENT, outcomeWindow, pendingReward, pulseReward, REWARD, REWARD_TEXT, taskReward, type Choice, type RejectReason, type RewardEvent, type RewardRule } from "@/lib/learning";
import type { Employee, Meeting, Nudge, Task } from "@/lib/types";
import { ActionError } from "./actions";
import { getStore, type Store } from "./store";

const soft = async <T,>(p: Promise<T>, fallback: T): Promise<T> => {
  try {
    return await p;
  } catch {
    return fallback;
  }
};
const rewardEvents = (store: Store) => soft(store.all<RewardEvent>("reward_events"), [] as RewardEvent[]);

export async function strategyStats(store: Store) {
  return learningStats([...historyCases(), ...liveCases(await rewardEvents(store))]);
}

/** After a run writes its proposals: one "choice" row per strategy chosen, with why. */
export async function recordChoices(store: Store, chosen: { nudge_id: string; joiner_id: string; strategy: Choice[] }[], today: string) {
  if (!chosen.length) return;
  const at = new Date().toISOString();
  const rows: RewardEvent[] = chosen.flatMap((c) => c.strategy.map((s) => ({ id: `ch_${c.nudge_id}_${s.decision}`, kind: "choice" as const, decision: s.decision, arm: s.arm, nudge_id: c.nudge_id, joiner_id: c.joiner_id, reward: 0, rule: s.how, reason: `${choiceLine(s)} ${s.why}`.slice(0, 500), on_date: today, created_at: at, options: s.options, propensity: s.propensity, window_end: outcomeWindow(today) })));
  await soft(store.insert("reward_events", rows as unknown as Record<string, unknown>[]), undefined);
}

/** Write the reward for each still-pending choice matched by `pick`. Returns how many were written. */
async function settle(store: Store, pick: (c: RewardEvent) => boolean, rule: RewardRule, today: string, detail = ""): Promise<number> {
  const events = await rewardEvents(store);
  const done = new Set(events.filter((e) => e.kind === "reward").map((e) => `${e.nudge_id}|${e.decision}`));
  const pending = events.filter((e) => e.kind === "choice" && !done.has(`${e.nudge_id}|${e.decision}`) && pick(e));
  if (!pending.length) return 0;
  const at = new Date().toISOString();
  const rows: RewardEvent[] = pending.map((c) => ({ id: `rw_${c.nudge_id}_${c.decision}`, kind: "reward", decision: c.decision, arm: c.arm, nudge_id: c.nudge_id, joiner_id: c.joiner_id, reward: REWARD[rule], rule, reason: `${REWARD_TEXT[rule]}${detail ? ` (${detail})` : ""}`, on_date: today, created_at: at }));
  await soft(store.insert("reward_events", rows as unknown as Record<string, unknown>[]), undefined);
  return rows.length;
}

/** A person rejected (dismissed) a proposal, or undid an Autopilot approval: −1 for every strategy it chose. */
/** A person's decision. The reason decides what it means for the strategy: only "Wrong recommendation" is −1;
 *  anything else is recorded at 0 (it closes the choice, so a later result doesn't score a proposal nobody used). */
export async function rewardDecision(store: Store, nudge: Pick<Nudge, "id">, decision: "approved" | "rejected" | "undone", actor: Pick<Employee, "name">, today: string, reason: RejectReason = "other") {
  const rule = decisionReward(decision, reason);
  if (!rule) return 0;
  return settle(store, (c) => c.nudge_id === nudge.id, rule, today, actor.name);
}

/** The proposals a task belongs to: its own task_id, or a task the plan change added. */
const linksTask = (n: Nudge, taskId: string) => n.task_id === taskId || (n.proposed_changes ?? []).some((c) => c.op === "add" && c.task.id === taskId);

/** A task was completed: +1 if within 3 working days of the proposal, −1 if later. */
export async function rewardTask(store: Store, task: Pick<Task, "id" | "employee_id">, today: string) {
  const nudges = (await soft(store.all<Nudge>("nudges"), [] as Nudge[])).filter((n) => n.employee_id === task.employee_id && n.status !== "dismissed" && linksTask(n, task.id));
  let n = 0;
  for (const nd of nudges) n += await settle(store, (c) => c.nudge_id === nd.id, taskReward(nd.created_on ?? today, today), today);
  return n;
}

/** A new pulse: up (+1) or down (−1) vs the previous one settles the joiner's pending at-risk choice. */
export async function rewardPulse(store: Store, joinerId: string, before: number | null, after: number, today: string) {
  if (before === null) return 0;
  const rule = pulseReward(before, after);
  if (!rule) return 0;
  return settle(store, (c) => c.joiner_id === joinerId && c.decision === "at_risk", rule, today, `${before} → ${after}`);
}

const MEETING_FOR: Record<string, Meeting["kind"][]> = { buddy_checkin: ["buddy_lunch", "buddy_coffee"], manager_1on1: ["manager_1on1", "check_in_30", "check_in_60", "check_in_90"], refresher_shadowing: ["shadowing"] };
/** A meeting was held: +1 for the joiner's pending at-risk choice whose strategy it is. */
export async function rewardMeeting(store: Store, meeting: Pick<Meeting, "joiner_id" | "kind" | "title">, today: string) {
  return settle(store, (c) => c.joiner_id === meeting.joiner_id && c.decision === "at_risk" && (MEETING_FOR[c.arm] ?? []).includes(meeting.kind), "meeting_happened", today, meeting.title);
}

/** Before each agent run: a proposal still undecided — or approved with its task still open — 3 working days on is −1. */
export async function sweepIgnored(store: Store, today: string) {
  const [nudges, tasks] = await Promise.all([soft(store.all<Nudge>("nudges"), [] as Nudge[]), soft(store.all<Task>("tasks"), [] as Task[])]);
  const open = (n: Nudge) => n.status === "proposed" || (n.status !== "dismissed" && tasks.some((t) => linksTask(n, t.id) && t.status !== "completed"));
  const late = new Set(nudges.filter((n) => n.created_on && n.created_on <= today && pendingReward(n.created_on, today) && open(n)).map((n) => n.id));
  // Welcome emails still unsent 3 working days after the style was chosen.
  const drafts = await soft(store.all<{ id: string; status: string }>("ai_drafts"), [] as { id: string; status: string }[]);
  const unsent = new Set(drafts.filter((d) => d.status !== "sent").map((d) => d.id));
  const lateDraft = (c: RewardEvent) => c.decision === "welcome_email" && !!c.nudge_id && unsent.has(c.nudge_id.split("#")[0]) && c.on_date <= today && !!pendingReward(c.on_date, today);
  if (!late.size && !(await rewardEvents(store)).some((c) => c.kind === "choice" && lateDraft(c))) return 0;
  return settle(store, (c) => (!!c.nudge_id && late.has(c.nudge_id)) || lateDraft(c), "ignored", today);
}

// ------------------------------------------------------------------ the welcome email (pre-joining pack)
// A draft's choices use nudge_id "<draft id>#<n>" (n = the how-many-th style chosen for it), so a regenerate starts fresh.
const forDraft = (draftId: string) => (c: RewardEvent) => !!c.nudge_id && c.nudge_id.startsWith(`${draftId}#`);

/** The pack chose a welcome-email style: one "choice" row (reward 0 while pending). */
export async function recordDraftChoice(store: Store, draftId: string, joinerId: string, choice: Choice, today: string) {
  const n = (await rewardEvents(store)).filter((e) => e.kind === "choice" && forDraft(draftId)(e)).length;
  await recordChoices(store, [{ nudge_id: `${draftId}#${n}`, joiner_id: joinerId, strategy: [choice] }], today);
}
/** Sent (approved): +1 within 3 working days of the draft, −1 later. */
export async function rewardDraftSent(store: Store, draftId: string, today: string) {
  const pending = (await rewardEvents(store)).filter((e) => e.kind === "choice" && forDraft(draftId)(e));
  let n = 0;
  for (const c of pending) n += await settle(store, (x) => x.id === c.id, taskReward(c.on_date, today), today, "welcome email sent");
  return n;
}
/** A person regenerated it: their rejection of that style (−1). */
export async function rewardDraftRejected(store: Store, draftId: string, actor: Pick<Employee, "name">, today: string) {
  return settle(store, forDraft(draftId), "rejected", today, `${actor.name} rewrote the welcome email`);
}

// ------------------------------------------------------------------ the panel ("How the agents learn") + proposal lines
export const BANDIT_NOTE = "A multi-armed bandit: it learns which strategy works on average. Learning per joiner type (contextual) is the next step.";

export async function learningPanel(input: { actorId: string }, store: Store = getStore()) {
  const people = await store.all<Employee>("employees");
  const actor = people.find((e) => e.id === input.actorId);
  if (!actor) throw new ActionError("Unknown person", 404);
  if (actor.role !== "hr" && actor.role !== "manager") throw new ActionError("For HR and managers", 403);
  const events = await rewardEvents(store);
  const stats = learningStats([...historyCases(), ...liveCases(events)]);
  const mine = actor.role === "hr" ? null : new Set(people.filter((e) => e.manager_id === actor.id).map((e) => e.id));
  const choices = events.filter((e) => e.kind === "choice" && (!mine || mine.has(e.joiner_id)));
  // One line per proposal (its main decision: the intervention, or the reminder's tone, then its send time).
  const byNudge: Record<string, string[]> = {};
  for (const c of choices.sort((a, b) => DECISION_ORDER.indexOf(a.decision) - DECISION_ORDER.indexOf(b.decision))) {
    const s = stats[c.decision].arms.find((a) => a.arm === c.arm)!;
    const how = c.rule === "default" ? "default" : c.rule === "best" ? "best" : "thompson";
    (byNudge[c.nudge_id!] ??= []).push(choiceLine({ arm: c.arm, rate: s.rate, n: s.n, how, alternatives: how === "best" ? alternativesOf(stats[c.decision], c.arm) : undefined }));
  }
  const live = events.filter((e) => e.kind === "reward");
  return {
    label: "Fictional earlier cohort (demo data)",
    minCases: MIN_CASES,
    earlyLabel: EARLY_SIGNAL,
    noExperiment: NO_EXPERIMENT,
    countsNote: COUNTS_NOTE,
    banditNote: BANDIT_NOTE,
    decisions: DECISION_ORDER.map((id) => {
      const s = stats[id];
      const made = choices.filter((c) => c.decision === id);
      return {
        ...s,
        favouriteLabel: ARM_LABEL[s.favourite],
        arms: s.arms.map((a) => ({ ...a, label: ARM_LABEL[a.arm] })),
        explore: EXPLORE[id],
        chosen: made.length,
        exploring: made.filter((c) => c.arm !== s.favourite).length,
      };
    }),
    byNudge,
    recent: actor.role === "hr" ? live.slice(-8).reverse().map((e) => ({ decision: e.decision, arm: ARM_LABEL[e.arm], reward: e.reward, reason: e.reason, on: e.on_date })) : [],
    // Only results that changed a score; a "no" for another reason is recorded (in recent) but not counted here.
    liveUpdates: live.filter((e) => e.reward !== 0).length,
  };
}

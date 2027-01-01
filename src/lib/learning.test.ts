// Outcome learning: the reward rules, Thompson sampling with a fixed seed, the small-sample guard (shown, never acted
// on), the 14 seeded proposals unchanged, live reward events written by the real actions, and the card counts
// (HR's learning updates + the manager's smaller card).
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { PAST_CASES } from "@/data/pastStrategies";
import { buildSeed } from "@/data/seed";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { planRun } from "@/lib/agents/coordinator";
import { betaSample, chooseStrategy, choiceLine, decisionReward, DECISIONS, EARLY_SIGNAL, EXPLORE, historyCases, learningStats, liveCases, MIN_CASES, pendingReward, pulseReward, REWARD, seededRng, taskReward, workingDaysBetween, type Case, type DecisionId, type RewardEvent } from "@/lib/learning";
import { mapTip, MIN_GROUP, patternsFor, practiceChecklist, successPatterns } from "@/lib/pastCohort";
import type { Nudge, Pulse } from "@/lib/types";
import { LEARNING_UPDATE_MINUTES, learningAssumption, summariseWork } from "@/lib/workSaved";
import fixture from "./__fixtures__/seedProposals.json";
import { setClock, updateTaskStatus } from "./server/actions";
import { runAgents } from "./server/agents";
import { approveNudge, dismissNudge } from "./server/approvals";
import { learningPanel, strategyStats, sweepIgnored } from "./server/learning";
import { markMeetingDone } from "./server/meetings";
import { submitPulse } from "./server/pulse";
import { freshMemory, memoryStore, type Store } from "./server/store";
import { managerWorkSaved, workSaved } from "./server/workSaved";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "off", chat: () => Promise.reject(new Error("off")) };
const seed = buildSeed();
let store: Store;
beforeEach(() => {
  store = memoryStore(freshMemory());
});
const events = () => store.all<RewardEvent>("reward_events");
const proposalShape = (n: Record<string, unknown>) => ({ kind: n.kind, agent: n.agent, employee_id: n.employee_id, task_id: n.task_id, recipient_role: n.recipient_role, recipient_id: n.recipient_id, reason: n.reason, summary: n.summary, draft_text: n.draft_text, signals: n.signals, proposed_changes: n.proposed_changes });
const sortKey = (a: { employee_id: unknown; reason: unknown; recipient_id: unknown }) => `${a.employee_id}${a.reason}${a.recipient_id}`;

describe("rewards come from results", () => {
  it("a task done within 3 working days is +1, later −1 (weekends don't count)", () => {
    expect(workingDaysBetween("2026-12-23", "2026-12-28")).toBe(3); // Thu, Fri, Mon
    expect(taskReward("2026-12-23", "2026-12-28")).toBe("done_in_time");
    expect(taskReward("2026-12-23", "2026-12-29")).toBe("done_late");
    expect([REWARD.done_in_time, REWARD.done_late]).toEqual([1, -1]);
  });
  it("still open: 0 (pending) for 3 working days, then ignored = −1", () => {
    expect(pendingReward("2026-12-23", "2026-12-28")).toBeNull();
    expect(pendingReward("2026-12-23", "2026-12-29")).toBe("ignored");
    expect(REWARD.ignored).toBe(-1);
  });
  it("the next pulse: up +1, down −1, the same → no event", () => {
    expect(pulseReward(2, 4)).toBe("pulse_up");
    expect(pulseReward(4, 2)).toBe("pulse_down");
    expect(pulseReward(3, 3)).toBeNull();
    expect([REWARD.pulse_up, REWARD.pulse_down, REWARD.meeting_happened]).toEqual([1, -1, 1]);
  });
  it("a person's no is −1 only for a wrong recommendation; an undo is neutral; an approval waits for the result", () => {
    expect(decisionReward("rejected")).toBe("rejected_other");
    expect(decisionReward("rejected", "wrong_recommendation")).toBe("rejected_wrong");
    expect(decisionReward("undone")).toBe("undone");
    expect(decisionReward("undone", "wrong_recommendation")).toBe("undone_wrong");
    expect(decisionReward("approved")).toBeNull();
    expect([REWARD.rejected_wrong, REWARD.rejected_other, REWARD.undone, REWARD.undone_wrong]).toEqual([-1, 0, 0, -1]);
  });
});

describe("Thompson sampling (Beta-Bernoulli, fixed seed)", () => {
  const stats = learningStats(historyCases());
  it("the history: the fictional earlier cohort, labelled, 10+ cases per strategy; favourites = what the agents do today", () => {
    expect(PAST_CASES.every((c) => /^pc_\d+$/.test(c.cohort_id))).toBe(true);
    expect(readFileSync("src/data/pastStrategies.ts", "utf8")).toMatch(/Fictional earlier cohort \(demo data\)/);
    for (const d of Object.values(stats)) {
      expect(d.early, d.id).toBe(false);
      expect(d.favourite, d.id).toBe(DECISIONS[d.id].default);
      for (const a of d.arms) expect(a.n).toBeGreaterThanOrEqual(MIN_CASES);
    }
  });
  it("Beta draws are reproducible and in [0, 1]; the same key and seed always choose the same", () => {
    const a = betaSample(5, 3, seededRng(7));
    expect(betaSample(5, 3, seededRng(7))).toBe(a);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThanOrEqual(1);
    const c1 = chooseStrategy("reminder_tone", "reminder|emp_x|overdue:emp_x|emp_x", stats);
    expect(chooseStrategy("reminder_tone", "reminder|emp_x|overdue:emp_x|emp_x", stats)).toEqual(c1);
    expect(c1.how).toBe("thompson");
    expect(c1.why).toMatch(/^Thompson sampling: friendly tone \d+\+\/\d+−, firm tone \d+\+\/\d+−; /);
  });
  it("strong favourites win almost always; close ones get explored", () => {
    const keys = Array.from({ length: 200 }, (_, i) => `k${i}`);
    const strong = keys.filter((k) => chooseStrategy("reminder_time", k, stats).arm === "morning").length;
    expect(strong).toBeGreaterThan(190);
    const close: Case[] = [...Array(12).fill({ decision: "reminder_tone", arm: "friendly", reward: 1, source: "history" }), ...Array(10).fill({ decision: "reminder_tone", arm: "friendly", reward: -1, source: "history" }), ...Array(11).fill({ decision: "reminder_tone", arm: "firm", reward: 1, source: "history" }), ...Array(10).fill({ decision: "reminder_tone", arm: "firm", reward: -1, source: "history" })];
    const cs = learningStats(close);
    const explored = keys.map((k) => chooseStrategy("reminder_tone", k, cs)).filter((c) => c.exploring);
    expect(explored.length).toBeGreaterThan(40);
    expect(explored[0].why).toMatch(/exploring/);
  });
  it("live results move the favourite: enough rejections of buddy check-ins and the agents switch", () => {
    const bad = [...Array.from({ length: 40 }, () => ({ kind: "reward" as const, decision: "at_risk" as const, arm: "buddy_checkin", reward: -1 })), ...Array.from({ length: 30 }, () => ({ kind: "reward" as const, decision: "at_risk" as const, arm: "manager_1on1", reward: 1 }))];
    const s = learningStats([...historyCases(), ...liveCases(bad)]);
    expect(s.at_risk.favourite).toBe("manager_1on1");
    expect(s.at_risk.arms.find((a) => a.arm === "buddy_checkin")!.live).toBe(40);
    const snap = { ...seed, nudges: [], agent_messages: [], events: [], meetings: seed.meetings } as unknown as Parameters<typeof planRun>[0];
    const p = planRun(snap, { strategies: s }).planned.find((x) => x.reason === "adaptive_journey")!;
    expect(p.strategy![0]).toMatchObject({ decision: "at_risk", arm: "manager_1on1" });
    expect(p.template).toMatch(/a 30-minute 1:1 with Ananya/);
  });
  it("the line on a proposal", () => {
    expect(choiceLine({ arm: "friendly", rate: 80, n: 30, how: "thompson" })).toBe("Chose friendly tone: worked 80% across 30 past cases.");
  });
});

describe("the small-sample guard: early signals are shown, never acted on", () => {
  it("a strategy with fewer than 10 cases → the decision uses the default, labelled", () => {
    const few: Case[] = [...Array(30).fill({ decision: "at_risk", arm: "buddy_checkin", reward: -1, source: "history" }), ...Array(6).fill({ decision: "at_risk", arm: "manager_1on1", reward: 1, source: "history" }), ...Array(20).fill({ decision: "at_risk", arm: "refresher_shadowing", reward: 1, source: "history" })];
    const s = learningStats(few);
    expect(s.at_risk.early).toBe(true);
    expect(s.at_risk.arms.find((a) => a.arm === "manager_1on1")!.early).toBe(true);
    const c = chooseStrategy("at_risk", "any", s);
    expect(c).toMatchObject({ arm: "buddy_checkin", how: "default", exploring: false });
    expect(c.why).toContain(EARLY_SIGNAL);
    expect(choiceLine(c)).toMatch(/early signal \(small sample\): default/);
  });
  it("patterns with fewer than 10 in either group are flagged; only 10+ / 10+ drive tips, checklists and recommendations", () => {
    const ps = successPatterns();
    const early = ps.filter((p) => p.early);
    expect(early.length).toBeGreaterThan(0);
    for (const p of ps) expect(p.early).toBe(p.nWith < MIN_GROUP || p.nWithout < MIN_GROUP);
    for (const dept of ["Technology", "HR", "Customer Success", "Product"]) {
      for (const p of patternsFor(dept)) expect(p.early, p.id).toBe(false);
      for (const c of practiceChecklist(dept)) expect(c.source.early).toBe(false);
    }
    expect(mapTip("CS Associate", "Customer Success").text).toMatch(/\(30 vs 30 joiners\)/); // was the CS pattern (5 vs 7)
    expect(readFileSync("src/components/PastCohort.tsx", "utf8")).toContain("Early signal (small sample)");
    expect(readFileSync("src/components/OutcomeLearning.tsx", "utf8")).toContain("earlyLabel");
  });
});

describe("the 14 seeded proposals are unchanged", () => {
  it("same kinds, targets and text as before outcome learning, with the choices recorded (all favourites, none exploring)", async () => {
    const r = await runAgents({ trigger: "demo_reset", actorId: "system" }, store, OFFLINE);
    expect(r.created).toBe(14);
    const now = (await store.all<Record<string, unknown>>("nudges")).map(proposalShape).sort((a, b) => sortKey(a as never).localeCompare(sortKey(b as never)));
    expect(now).toEqual(fixture);
    const ch = (await events()).filter((e) => e.kind === "choice");
    expect(ch).toHaveLength(1 + 2 * 11); // the at-risk plan change + 11 reminders × (send time, tone)
    expect(new Set(ch.map((c) => `${c.decision}:${c.arm}`))).toEqual(new Set(["at_risk:buddy_checkin", "reminder_time:morning", "reminder_tone:friendly"]));
    // The at-risk intervention never explores ("best"); reminders are sampled.
    expect(ch.every((c) => c.reward === 0 && c.rule === (c.decision === "at_risk" ? "best" : "thompson"))).toBe(true);
    expect((await events()).some((e) => e.kind === "reward")).toBe(false);
  });
  it("a re-run doesn't add choices or change the proposals", async () => {
    await runAgents({ trigger: "demo_reset", actorId: "system" }, store, OFFLINE);
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    expect((await events()).filter((e) => e.kind === "choice")).toHaveLength(23);
    expect((await store.all<Nudge>("nudges")).filter((n) => n.status === "proposed")).toHaveLength(14);
  });
});

describe("live reward events", () => {
  beforeEach(async () => {
    await runAgents({ trigger: "demo_reset", actorId: "system" }, store, OFFLINE);
  });
  const nudge = async (reason: string, emp = "emp_sneha") => (await store.all<Nudge>("nudges")).find((n) => n.reason === reason && n.employee_id === emp)!;
  it("a person's “wrong recommendation” = −1 for each strategy the proposal chose", async () => {
    const n = await nudge("overdue:emp_neha", "emp_priya");
    await dismissNudge({ actorId: "emp_neha", nudgeId: n.id, reason: "Already on it", rejectReason: "wrong_recommendation" }, store);
    const rw = (await events()).filter((e) => e.kind === "reward" && e.nudge_id === n.id);
    expect(rw.map((e) => [e.decision, e.arm, e.reward, e.rule]).sort()).toEqual([["reminder_time", "morning", -1, "rejected_wrong"], ["reminder_tone", "friendly", -1, "rejected_wrong"]]);
    expect(rw[0].reason).toMatch(/said no: wrong recommendation \(Neha Kapoor\)/);
    expect((await strategyStats(store)).reminder_tone.arms.find((a) => a.arm === "friendly")!.live).toBe(1);
  });
  it("the check-in the plan change added, done within 3 working days = +1 (one reward per choice)", async () => {
    const n = await nudge("adaptive_journey");
    await approveNudge({ actorId: "emp_ananya", nudgeId: n.id }, store);
    await updateTaskStatus({ actorId: "emp_pooja", taskId: "emp_sneha__adapt_buddy_checkin", status: "completed" }, store);
    const rw = (await events()).filter((e) => e.kind === "reward" && e.nudge_id === n.id);
    expect(rw).toHaveLength(1);
    expect(rw[0]).toMatchObject({ decision: "at_risk", arm: "buddy_checkin", reward: 1, rule: "done_in_time" });
    await submitPulse({ actorId: "emp_sneha", score: 5 }, store);
    expect((await events()).filter((e) => e.kind === "reward" && e.nudge_id === n.id)).toHaveLength(1);
  });
  it("the next pulse up settles the at-risk intervention (+1)", async () => {
    const prev = (await store.all<Pulse>("pulses")).filter((p) => p.employee_id === "emp_sneha").sort((a, b) => b.week_start.localeCompare(a.week_start))[0];
    await submitPulse({ actorId: "emp_sneha", score: Math.min(5, prev.score + 2) }, store);
    const rw = (await events()).find((e) => e.kind === "reward" && e.decision === "at_risk")!;
    expect(rw).toMatchObject({ arm: "buddy_checkin", reward: 1, rule: "pulse_up" });
  });
  it("the buddy meeting happening settles a buddy check-in (+1)", async () => {
    await setClock({ actorId: "emp_meera", today: "2026-12-30" }, store); // Sneha's buddy coffee with Pooja is on 30 Dec
    await markMeetingDone({ actorId: "emp_pooja", meetingId: "mt_sneha_buddy_coffee" }, store);
    expect((await events()).find((e) => e.kind === "reward" && e.decision === "at_risk")).toMatchObject({ arm: "buddy_checkin", reward: 1, rule: "meeting_happened" });
  });
  it("still undecided 3 working days later = ignored (−1), written before the next run", async () => {
    await setClock({ actorId: "emp_meera", today: "2026-12-30" }, store);
    expect(await sweepIgnored(store, "2026-12-30")).toBe(23);
    const rw = (await events()).filter((e) => e.kind === "reward");
    expect(rw.every((e) => e.reward === -1 && e.rule === "ignored")).toBe(true);
    expect(await sweepIgnored(store, "2026-12-30")).toBe(0);
  });
});

describe("the panel and the cards", () => {
  it("How the agents learn: per decision point, strategies with +/−, rate, cases, favourite, and a line per proposal", async () => {
    await runAgents({ trigger: "demo_reset", actorId: "system" }, store, OFFLINE);
    const p = await learningPanel({ actorId: "emp_meera" }, store);
    expect(p.decisions.map((d) => d.id)).toEqual(["at_risk", "reminder_time", "reminder_tone", "welcome_email"]);
    expect(p.decisions[0].arms.map((a) => a.arm)).toEqual(["buddy_checkin", "manager_1on1", "refresher_shadowing"]);
    expect(p.decisions.find((d) => d.id === "reminder_time")).toMatchObject({ chosen: 11, exploring: 0 });
    expect(Object.keys(p.byNudge)).toHaveLength(12);
    const lines = Object.values(p.byNudge).flat();
    expect(lines.every((l) => /^Chose .+: worked \d+% across \d+ past cases\./.test(l))).toBe(true);
    // The at-risk line also lists the other strategies, so a person can choose one.
    expect(lines.filter((l) => l.startsWith("Chose buddy check-in"))).toEqual(["Chose buddy check-in: worked 78% across 18 past cases. The best so far, never an experiment; a person can choose another: manager 1:1 40% (15 cases), refresher / mentor shadowing 30% (27 cases)."]);
    expect(p.noExperiment).toBe("We don't experiment on joiners who need help");
    expect(p.decisions.map((d) => [d.id, d.explore])).toEqual([["at_risk", false], ["reminder_time", true], ["reminder_tone", true], ["welcome_email", true]]);
    const mgr = await learningPanel({ actorId: "emp_neha" }, store);
    expect(Object.keys(mgr.byNudge)).toHaveLength(2); // Priya's two reminders
    await expect(learningPanel({ actorId: "emp_sneha" }, store)).rejects.toThrow(/HR and managers/);
  });
  it("HR's card counts learning updates at their listed minutes, in the tooltip too", () => {
    const base = { today: "2026-12-23", realToday: "2026-12-31", viewerId: "emp_meera", nudges: [], events: [], quizAttempts: [], anonQuestions: [], aiCalls: [], scenarios: [], runBands: {} };
    const w = summariseWork({ ...base, rewards: [{ kind: "reward", reward: -1, on_date: "2026-12-22" }, { kind: "reward", reward: 1, on_date: "2026-12-23" }, { kind: "choice", reward: 0, on_date: "2026-12-23" }, { kind: "reward", reward: 1, on_date: "2026-11-01" }] });
    expect(w.learningUpdates).toBe(2);
    expect(w.minutes).toBe(2 * LEARNING_UPDATE_MINUTES);
    expect(learningAssumption()).toBe("checking whether a reminder or intervention worked, and adjusting the approach: 5 min");
    expect(readFileSync("src/components/AiWorkCard.tsx", "utf8")).toContain("learningAssumption()");
  });
  it("after the reset: HR 3.4 h with 0 learning updates; the manager card counts only their own joiners", async () => {
    await runAgents({ trigger: "demo_reset", actorId: "system" }, store, OFFLINE);
    const at = new Date("2026-12-31T06:00:00Z");
    const hr = await workSaved({ actorId: "emp_meera" }, store, at);
    expect([hr.hours, hr.learningUpdates]).toEqual([3.4, 0]);
    const ananya = await managerWorkSaved({ actorId: "emp_ananya" }, store, at);
    expect(ananya.counts).toMatchObject({ question: 0, scenario: 0 });
    expect(ananya.counts.reminder).toBeGreaterThan(0);
    expect(ananya.hours).toBeLessThan(hr.hours);
    const neha = await managerWorkSaved({ actorId: "emp_neha" }, store, at);
    expect(neha.counts.reminder).toBe(2); // Priya's two reminders (to Neha, to Priya)
    await expect(managerWorkSaved({ actorId: "emp_meera" }, store)).rejects.toThrow(/for managers/);
    await expect(workSaved({ actorId: "emp_ananya" }, store)).rejects.toThrow(/for HR/);
  });
});

describe("stakes guard: no random exploration on joiners who need help", () => {
  const stats = learningStats(historyCases());
  it("only the low-stakes decisions may explore", () => {
    expect(EXPLORE).toEqual({ at_risk: false, reminder_time: true, reminder_tone: true, welcome_email: true });
  });
  it("the at-risk intervention is always the best strategy so far, for every joiner, with the others listed best first", () => {
    const keys = Array.from({ length: 300 }, (_, i) => `plan_change|emp_${i}|adaptive_journey|emp_${i}`);
    const picks = keys.map((k) => chooseStrategy("at_risk", k, stats));
    expect(new Set(picks.map((c) => c.arm))).toEqual(new Set(["buddy_checkin"]));
    expect(picks.every((c) => c.how === "best" && !c.exploring && Object.keys(c.draws).length === 0)).toBe(true);
    expect(picks[0].alternatives).toEqual([{ arm: "manager_1on1", rate: 40, n: 15 }, { arm: "refresher_shadowing", rate: 30, n: 27 }]);
    expect(picks[0].why).toMatch(/^We don't experiment on joiners who need help: the best strategy so far, buddy check-in \(78% across 18 cases\)\. Other options: manager 1:1 40% \(15 cases\), refresher \/ mentor shadowing 30% \(27 cases\)\.$/);
  });
  it("even when the strategies are close (where sampling would explore), at-risk takes the leader; a reminder still explores", () => {
    const close: Case[] = [];
    const add = (decision: DecisionId, arm: string, plus: number, minus: number) => {
      for (let i = 0; i < plus; i++) close.push({ decision, arm, reward: 1, source: "history" });
      for (let i = 0; i < minus; i++) close.push({ decision, arm, reward: -1, source: "history" });
    };
    add("at_risk", "buddy_checkin", 11, 9); add("at_risk", "manager_1on1", 10, 10); add("at_risk", "refresher_shadowing", 10, 10);
    add("reminder_tone", "friendly", 11, 9); add("reminder_tone", "firm", 10, 10);
    const cs = learningStats(close);
    const keys = Array.from({ length: 200 }, (_, i) => `k${i}`);
    expect(keys.every((k) => chooseStrategy("at_risk", k, cs).arm === "buddy_checkin")).toBe(true);
    expect(keys.some((k) => chooseStrategy("reminder_tone", k, cs).exploring)).toBe(true);
  });
  it("a small sample still uses the default (the early-signal rule comes first)", () => {
    const s = learningStats([]);
    expect(chooseStrategy("at_risk", "any", s)).toMatchObject({ arm: "buddy_checkin", how: "default", exploring: false });
  });
  it("the panel says so, and AI.md explains it", () => {
    const ui = readFileSync("src/components/OutcomeLearning.tsx", "utf8");
    expect(ui).toContain("<b>{panel.noExperiment}.</b> Random exploration is only for low-stakes choices");
    expect(ui).toContain("Never explores: always the best");
    expect(readFileSync("docs/AI.md", "utf8")).toContain("We don't experiment on joiners who need help");
  });
});

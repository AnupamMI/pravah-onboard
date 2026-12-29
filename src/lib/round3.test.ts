// Round 3: expectation check, belonging + survey cadence, paced content + 2-minute summaries, onboarding pods.
import { beforeEach, describe, expect, it } from "vitest";
import { EXPECTED_PROGRESS } from "@/data/seed";
import { expectationCandidate, podLunchCandidates } from "@/lib/agentRules";
import type { ChatMessage, LlmProvider } from "@/lib/assistant/llm-types";
import { extractThemes } from "@/lib/agents/insight";
import { planRun } from "@/lib/agents/coordinator";
import { checkpointState, checkpointSummaries, CHECKIN_WINDOWS } from "@/lib/checkins";
import { addDays } from "@/lib/dates";
import { alignment, EXPECT, quotedFrom, terms } from "@/lib/expectations";
import { computeHealth } from "@/lib/health";
import { learningItems, PACED, readMinutes, todaysLearning } from "@/lib/paced";
import { groupPods, newPodMilestones, podMilestones, podsOf, podSummaries, POD } from "@/lib/pods";
import { noHelpStreak } from "@/lib/pulse";
import { quoteInDoc, rulesSummary, validateSummary } from "@/lib/summary";
import type { AppEvent, Employee, Feedback, Pulse, Snapshot, Task } from "@/lib/types";
import { joinerSummary } from "@/lib/views";
import { addFeedback, cleanAnswers, setClock } from "@/lib/server/actions";
import { checkPodMilestones, myPodStatus, setPodOptOut } from "@/lib/server/pods";
import { documentSummary } from "@/lib/server/summary";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "@/lib/server/store";

function fake(reply: (messages: ChatMessage[]) => string) {
  const state = { calls: 0 };
  const provider: LlmProvider = {
    name: "fake",
    model: "fake-model",
    available: true,
    async chat(messages) {
      state.calls++;
      return { content: reply(messages), tool_calls: [], usage: { in: 100, out: 20 } };
    },
  };
  return { provider, state };
}

let mem: ReturnType<typeof freshMemory>;
let store: Store;
let snap: Snapshot;
beforeEach(async () => {
  mem = freshMemory();
  store = memoryStore(mem);
  snap = await loadSnapshot(store);
});
const person = (id: string) => snap.employees.find((e) => e.id === id)!;
const fb = (over: Partial<Feedback>): Feedback => ({ id: crypto.randomUUID(), employee_id: "emp_x", author_id: "emp_x", kind: "expectations", rating: null, text: "", answers: null, created_at: "2026-12-01T10:00:00.000Z", ...over });

// ------------------------------------------------------------------ A. expectation check
describe("expectation check (rules decide the status)", () => {
  it("seed: Rohan and Aarav aligned, Priya partly aligned, Sneha gap", () => {
    const status = (id: string) => alignment(snap.feedback, id)?.status;
    expect(status("emp_rohan")).toBe("aligned");
    expect(status("emp_aarav")).toBe("aligned");
    expect(status("emp_priya")).toBe("partly");
    expect(status("emp_sneha")).toBe("gap");
  });

  it("classifies by term coverage, and a low Day-30 'how close is the role' is always a gap", () => {
    const measures = fb({ kind: "success_measures", author_id: "emp_m", text: "Ship payment features. Review pull requests weekly." });
    const pre = (work: string) => fb({ kind: "expectations", answers: { work, success: "", unsure: "" } });
    expect(alignment([measures, pre("Shipping payment features and reviewing pull requests")], "emp_x")?.status).toBe("aligned");
    expect(alignment([measures, pre("Shipping payment work")], "emp_x")?.status).toBe("partly");
    expect(alignment([measures, pre("Designing the brand and the office events")], "emp_x")?.status).toBe("gap");
    // Day-30 answers win over pre-joining ones; role_match ≤ 2 forces a gap even with full coverage.
    const d30 = fb({ kind: "day30_survey", rating: 4, created_at: "2026-12-20T10:00:00.000Z", answers: { work: "Shipping payment features and reviewing pull requests", success: "", unsure: "", role_match: EXPECT.ROLE_MATCH_GAP_MAX } });
    const a = alignment([measures, pre("Shipping payment features and reviewing pull requests"), d30], "emp_x")!;
    expect(a.basis).toBe("day30");
    expect(a.status).toBe("gap");
    // Nothing to compare yet → no status (and no signal).
    expect(alignment([pre("anything")], "emp_x")).toBeNull();
    expect(terms("closing hires").has("clos")).toBe(true);
  });

  it("differences are quoted word for word from the answers and the success measures", () => {
    for (const id of ["emp_priya", "emp_sneha"]) {
      const a = alignment(snap.feedback, id)!;
      expect(a.differences.length).toBeGreaterThan(0);
      for (const d of a.differences) {
        expect(quotedFrom(d.expected, [a.expectations.work])).toBe(true);
        expect(quotedFrom(d.measures, [a.measures])).toBe(true);
      }
    }
    expect(quotedFrom("not in there", ["something else"])).toBe(false);
  });

  it("a gap is a health signal and a Journey proposal to the manager; partly / aligned are not", () => {
    const health = (id: string) => computeHealth(person(id), snap.tasks.filter((t) => t.employee_id === id), snap.feedback, snap.today, snap.quiz_attempts, snap.pulses);
    expect(health("emp_sneha").signals.find((s) => s.key === "expectations")?.points).toBe(-EXPECT.GAP_POINTS);
    expect(health("emp_priya").signals.some((s) => s.key === "expectations")).toBe(false);
    const c = expectationCandidate(snap, person("emp_sneha"))!;
    expect(c).toMatchObject({ agent: "journey", kind: "reminder", reason: "expectations_gap", recipient_id: "emp_ananya" });
    expect(c.summary).toMatch(/^Clarify role expectations with Sneha in your next 1:1 — Sneha expected “.+”, success measures say “.+”$/);
    expect(expectationCandidate(snap, person("emp_priya"))).toBeNull();
    expect(expectationCandidate(snap, person("emp_rohan"))).toBeNull();
    // Through the coordinator: it's a proposal (human approval), never an action.
    const plan = planRun(snap);
    const p = plan.planned.find((x) => x.reason === "expectations_gap")!;
    expect(p.employee_id).toBe("emp_sneha");
    expect(p.state).toBe("new");
    expect(plan.lines.journey.some((l) => /Expectation check for Sneha/.test(l.text))).toBe(true);
  });
});

// ------------------------------------------------------------------ B. belonging + survey cadence
describe("belonging signal", () => {
  const pl = (week: string, help: boolean | null): Pulse => ({ id: week, employee_id: "emp_x", week_start: week, score: 4, blocker: null, help, created_at: addDays(week, 4) });
  it("two 'Not really' in a row = signal; one is not, and a Yes in between breaks it", () => {
    const today = "2026-12-23";
    expect(noHelpStreak([pl("2026-12-07", true), pl("2026-12-14", false)], "emp_x", today)).toBeNull();
    expect(noHelpStreak([pl("2026-12-07", false), pl("2026-12-14", false)], "emp_x", today)?.length).toBe(2);
    expect(noHelpStreak([pl("2026-11-30", false), pl("2026-12-07", true), pl("2026-12-14", false)], "emp_x", today)).toBeNull();
    // Skipped answers don't count either way.
    expect(noHelpStreak([pl("2026-12-07", false), pl("2026-12-14", null), pl("2026-12-21", false)], "emp_x", "2026-12-28")?.length).toBe(2);
  });
  it("Sneha (seed) has it in health and as an Insight theme", () => {
    const h = computeHealth(person("emp_sneha"), snap.tasks.filter((t) => t.employee_id === "emp_sneha"), snap.feedback, snap.today, snap.quiz_attempts, snap.pulses);
    expect(h.signals.some((s) => s.key === "belonging")).toBe(true);
    const themes = extractThemes(snap, snap.employees.filter((e) => e.role === "joiner"));
    expect(themes.find((t) => t.id === "belonging")?.evidence[0].joiner).toBe("Sneha Iyer");
  });
});

describe("Week-1 and Day-60 survey windows", () => {
  const j = (joining: string): Employee => ({ id: "emp_x", name: "X", department: "HR", designation: "X", manager_id: null, buddy_id: null, joining_date: joining, role: "joiner", email: "x@acevector.example" });
  it("open / locked / closed / done by journey day", () => {
    const joiner = j("2026-12-01");
    const st = (kind: "week1_checkin" | "day60_survey", day: number, fbk: Feedback[] = []) => checkpointState(kind, joiner, [], fbk, addDays("2026-12-01", day)).state;
    expect(st("week1_checkin", CHECKIN_WINDOWS.week1_checkin.from - 1)).toBe("locked");
    expect(st("week1_checkin", CHECKIN_WINDOWS.week1_checkin.from)).toBe("open");
    expect(st("week1_checkin", CHECKIN_WINDOWS.week1_checkin.to)).toBe("open");
    expect(st("week1_checkin", CHECKIN_WINDOWS.week1_checkin.to + 1)).toBe("closed");
    expect(st("day60_survey", 59)).toBe("locked");
    expect(st("day60_survey", 60)).toBe("open");
    expect(st("day60_survey", 66)).toBe("closed");
    expect(st("week1_checkin", 7, [fb({ kind: "week1_checkin" })])).toBe("done");
  });
  it("the server accepts a check-in only inside its window, with every answer", async () => {
    mem.feedback = mem.feedback.filter((f) => !(f.employee_id === "emp_priya" && f.kind === "week1_checkin"));
    const send = () => addFeedback({ actorId: "emp_priya", employeeId: "emp_priya", kind: "week1_checkin", rating: null, text: "", answers: { setup: "yes", who_to_ask: "partly", clarity: "no" } }, store);
    await expect(send()).rejects.toThrow(/isn't open/); // Priya is on Day 17
    await setClock({ actorId: "emp_meera", today: "2026-12-13" }, store); // her Day 7
    const row = await send();
    expect(row.answers).toEqual({ setup: "yes", who_to_ask: "partly", clarity: "no" });
    await expect(send()).rejects.toThrow(/Already answered/);
    expect(() => cleanAnswers("week1_checkin", { setup: "yes" })).toThrow(/all three/);
    // Kabir (Day 12) can't take the Day-60 survey yet.
    await expect(addFeedback({ actorId: "emp_kabir", employeeId: "emp_kabir", kind: "day60_survey", rating: null, text: "", answers: { integration: 4, confidence: 4, blockers: "" } }, store)).rejects.toThrow(/isn't open/);
  });
  it("HR insights cover all four checkpoints", () => {
    const rows = checkpointSummaries(snap.employees.filter((e) => e.role === "joiner"), snap.tasks, snap.feedback, snap.today);
    expect(rows.map((r) => r.short)).toEqual(["Week 1", "Day 30", "Day 60", "Day 90"]);
    expect(rows[0]).toMatchObject({ responses: 5, eligible: 5 });
    expect(rows[0].lowest?.joiner).toBe("Sneha Iyer");
    expect(rows[2]).toMatchObject({ responses: 1 }); // Rohan
  });
});

// ------------------------------------------------------------------ C. paced content + summaries
describe("Today's 15 minutes", () => {
  it("releases items by journey day (the linked activity's start date), most urgent first, ~15 minutes", () => {
    const items = learningItems("emp_kabir", snap.tasks, snap.activities, snap.documents);
    expect(items.length).toBeGreaterThan(2);
    const joined = person("emp_kabir").joining_date!;
    const early = todaysLearning(items, addDays(joined, -20));
    const later = todaysLearning(items, snap.today);
    expect(early.released).toBeLessThan(later.released);
    for (const i of items) expect(i.releases).toBe(i.task.start_date);
    // Only released items are offered, never more than the daily budget (unless a single item is longer).
    const t = todaysLearning(items.map((i) => ({ ...i, done: false })), snap.today);
    expect(t.today.every((i) => i.releases <= snap.today)).toBe(true);
    expect(t.today.length).toBeLessThanOrEqual(PACED.MAX_ITEMS);
    expect(t.today.length === 1 || t.minutes <= PACED.DAILY_MINUTES).toBe(true);
    expect(readMinutes({ body: "word ".repeat(450) })).toBe(3);
  });
});

describe("2-minute summaries come from the document only", () => {
  const doc = () => snap.documents.find((d) => d.id === "doc_leave")!;
  it("key points without a word-for-word quote are dropped; too few left → rules summary", () => {
    const d = doc();
    const good = rulesSummary(d).points.slice(0, 3).map((p) => ({ text: p.text, quote: p.quote }));
    const raw = { points: [...good, { text: "You get 40 days of leave", quote: "employees get 40 days of paid leave" }], for_you: { general: "Plan leave early.", HR: "Check the HRMS." } };
    const s = validateSummary(d, raw)!;
    expect(s.source).toBe("llm");
    expect(s.points).toHaveLength(3);
    expect(s.points.every((p) => quoteInDoc(p.quote, d))).toBe(true);
    expect(validateSummary(d, { points: [{ text: "made up", quote: "this sentence is not in the policy at all" }], for_you: { general: "x" } })).toBeNull();
    expect(rulesSummary(d).points.every((p) => quoteInDoc(p.quote, d))).toBe(true);
  });
  it("server: invented quotes fall back to the rules; a good summary is cached per version (no second call)", async () => {
    const bad = fake(() => JSON.stringify({ points: [{ text: "a", quote: "nothing like this is in the document" }, { text: "b", quote: "nor is this sentence anywhere" }], for_you: { general: "x" } }));
    const r1 = await documentSummary("doc_leave", store, bad.provider);
    expect(r1.summary.source).toBe("rules");
    const quotes = rulesSummary(doc()).points.slice(0, 3);
    const good = fake(() => JSON.stringify({ points: quotes.map((q) => ({ text: q.text, quote: q.quote })), for_you: { general: "Plan your leave early." } }));
    const r2 = await documentSummary("doc_leave", store, good.provider);
    expect(r2.summary.source).toBe("llm");
    const r3 = await documentSummary("doc_leave", store, good.provider);
    expect(r3.cached).toBe(true);
    expect(good.state.calls).toBe(1);
  });
});

// ------------------------------------------------------------------ D. pods
describe("onboarding pods", () => {
  const mk = (id: string, joining: string, department: string): Employee => ({ id, name: id, department, designation: "X", manager_id: null, buddy_id: null, joining_date: joining, role: "joiner", email: `${id}@acevector.example` });
  it("seed: grouped by joining week — Sneha + Aarav, Priya + Kabir, Rohan alone", () => {
    const pods = podsOf(snap.pods, snap.employees).map((p) => p.members.map((m) => m.id).sort());
    expect(pods).toEqual([["emp_rohan"], ["emp_aarav", "emp_sneha"], ["emp_kabir", "emp_priya"]]);
  });
  it("same week only, at most 3, and a different department is preferred", () => {
    const pods = groupPods([mk("a", "2027-01-04", "Tech"), mk("b", "2027-01-05", "Tech"), mk("c", "2027-01-06", "HR"), mk("d", "2027-01-07", "CS"), mk("e", "2027-01-20", "Tech")]);
    expect(pods.map((p) => p.members.map((m) => m.id))).toEqual([["a", "c", "d"], ["b"], ["e"]]);
    expect(pods.every((p) => p.members.length <= POD.MAX_SIZE)).toBe(true);
  });
  it("a pod milestone fires only when EVERY member has finished the phase (logged once)", async () => {
    const pods = podsOf(snap.pods, snap.employees);
    expect(podMilestones(pods, snap.tasks)).toEqual([]); // Priya's pre-joining isn't finished (Kabir's is)
    const finish = (key: string) => {
      const t = mem.tasks.find((x) => x.id === `emp_priya__${key}`) as unknown as Task;
      Object.assign(t, { status: "completed", completed_at: "2026-12-23T12:00:00.000Z" });
    };
    finish("success_measures");
    expect(await checkPodMilestones(store)).toEqual([]); // one still open
    finish("mgr_buddy_calls");
    const fired = await checkPodMilestones(store);
    expect(fired).toMatchObject([{ pod_id: "pod_20261206", phase: "pre" }]);
    expect(await checkPodMilestones(store)).toEqual([]); // idempotent
    const ev = (mem.events as unknown as AppEvent[]).filter((e) => e.action === "pod.milestone");
    expect(ev).toHaveLength(1);
    expect(ev[0].entity_id).toBe("pod_20261206:pre");
  });
  it("a pod lunch is proposed to HR only after Days 1–30 together", async () => {
    expect(podLunchCandidates(snap, snap.employees.filter((e) => e.role === "joiner"))).toEqual([]);
    const ev: AppEvent = { id: "e1", actor: "system", action: "pod.milestone", entity: "pod", entity_id: "pod_20261206:onboarding", before: null, after: null, at: "2026-12-23T12:00:00Z", source: null, on_date: "2026-12-23" };
    const c = podLunchCandidates({ ...snap, events: [...snap.events, ev] }, snap.employees.filter((e) => e.role === "joiner"));
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ reason: "pod_lunch:pod_20261206", recipient_role: "hr", kind: "reminder" });
    expect(c[0].template).toMatch(/a demo — nothing is really booked/);
    expect(newPodMilestones(podsOf(snap.pods, snap.employees), snap.tasks, [ev])).toEqual([]);
  });
  it("no individual ranking anywhere: pod views carry names and teams only, in joining order", () => {
    const rows = podSummaries(podsOf(snap.pods, snap.employees), snap.events);
    for (const r of rows) for (const m of r.members) expect(Object.keys(m).sort()).toEqual(["department", "designation", "id", "name"]);
    expect(JSON.stringify(rows)).not.toMatch(/progress|score|rank|health|percent/i);
    expect(rows.map((r) => r.name)).toEqual(["Pod of 30 Sept", "Pod of 22 Nov", "Pod of 6 Dec"]);
  });
  it("opting out is private: no event, and the snapshot never shows it", async () => {
    const before = mem.events.length;
    await setPodOptOut({ actorId: "emp_aarav", optOut: true }, store);
    expect(mem.events.length).toBe(before);
    const s = await loadSnapshot(store);
    expect(s.pods.some((m) => m.employee_id === "emp_aarav")).toBe(false);
    expect(s.pods.every((m) => !("opted_out" in m))).toBe(true);
    expect(await myPodStatus("emp_aarav", store)).toEqual({ inPod: true, optedOut: true });
  });
});

// ------------------------------------------------------------------ progress table
describe("progress table unchanged", () => {
  it("75 / 45 / 90 / 35 / 60 at the demo date", () => {
    for (const [id, pct] of Object.entries(EXPECTED_PROGRESS)) expect(joinerSummary(snap, person(id)).progress).toBe(pct);
  });
});

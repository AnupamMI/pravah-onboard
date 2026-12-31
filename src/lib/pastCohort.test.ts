// Past-cohort learning: the pattern maths, the number check on AI wording, mentor ranking (opt-in, same role, no
// personal attributes), what each role sees, the new recommendation rule, go-live readiness and the manager's
// decision, the journey-map tips, the AI learning plan (validator, second check, rules fallback), the card counts,
// the cohort table, and that the seed is unchanged (75/45/90/35/60, the same 14 proposals).
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { ROLE_TIPS } from "@/data/milestoneRewards";
import { BEHAVIOUR_FIELDS, OUTCOME_FIELDS, PAST_COHORT, PAST_COHORT_LABEL, type PastJoiner } from "@/data/pastCohort";
import { buildSeed, EXPECTED_PROGRESS } from "@/data/seed";
import type { ChatMessage, LlmProvider } from "@/lib/assistant/llm-types";
import { learningDoc, pathItems, PLAN_SYSTEM_PROMPT, rulesPlan, validatePlan } from "@/lib/learningPlan";
import { behindPattern, goLiveReadiness, learningWork, mapTip, patternSentence, patternTip, practiceChecklist, readinessScore, successPatterns, suggestMentors, validPatternSentence } from "@/lib/pastCohort";
import { PLAN_AI, liveAiKeys } from "@/lib/planAi";
import { recommendFor, RECOMMEND, type RecInput } from "@/lib/recommend";
import { progress } from "@/lib/rules";
import type { AppEvent, Meeting, Nudge, Task } from "@/lib/types";
import { MINUTES_PER_TASK, summariseWork, workAssumptions } from "@/lib/workSaved";
import { runAgents } from "./server/agents";
import { bookShadowing, decideGoLive, explainPatterns, generateLearningPlan, gradePlanCheck, learningView, shadowingMeetingId } from "./server/pastCohort";
import { recommendations } from "./server/recommendations";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "./server/store";
import { testDb } from "@/test/pgHarness";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "off", chat: () => Promise.reject(new Error("off")) };
function fakeLlm(reply: (system: string, user: string) => unknown): LlmProvider & { calls: number } {
  const llm = {
    name: "fake",
    model: "fake-model",
    available: true,
    calls: 0,
    chat: async (messages: ChatMessage[]) => {
      llm.calls++;
      return { content: JSON.stringify(reply(String(messages[0].content), String(messages[1].content))), tool_calls: [], model: "fake-model" };
    },
  };
  return llm as LlmProvider & { calls: number };
}

/** A tiny fixed cohort: 10 Technology joiners; 5 finished shadowing by Day 25 (4 did well), 5 didn't (1 did well). */
function fixed(): PastJoiner[] {
  const base: Omit<PastJoiner, "id" | "name" | "shadow_done_day" | "review_rating" | "retained_12m" | "mentor_opt_in" | "designation"> = {
    department: "Technology", joined_on: "2025-01-01", years_in_role: 1.5, shadowing_days: 5, buddy_calls_m1: 1, manager_calls_m1: 2, job_check_first_try: false, check_score: 70, posh_done_day: 10, kra_day: 20, mandatory_done_by_d30: true, days_to_go_live: 35, survey30: 3, survey90: 3,
  };
  return Array.from({ length: 10 }, (_, i) => {
    const early = i < 5;
    const good = early ? i < 4 : i === 5;
    return { ...base, id: `t_${i}`, name: `Test Person ${i}`, designation: i % 2 ? "Product Engineer" : "Software Engineer", shadow_done_day: early ? 20 : 35, review_rating: good ? 5 : 2, retained_12m: good, mentor_opt_in: i !== 0 };
  });
}

let store: Store;
beforeEach(() => {
  store = memoryStore(freshMemory());
});
const seed = buildSeed();
const person = (id: string) => seed.employees.find((e) => e.id === id)!;

describe("the fictional earlier cohort", () => {
  it("60 past joiners across the five departments, none of them the current joiners, labelled as demo data", () => {
    expect(PAST_COHORT).toHaveLength(60);
    expect(new Set(PAST_COHORT.map((p) => p.department))).toEqual(new Set(["Technology", "HR", "Customer Success", "Product", "Operations"]));
    const current = new Set(seed.employees.map((e) => e.name));
    expect(PAST_COHORT.some((p) => current.has(p.name))).toBe(false);
    expect(PAST_COHORT_LABEL).toBe("Fictional earlier cohort (demo data)");
    expect(readFileSync("src/components/PastCohort.tsx", "utf8")).toContain(PAST_COHORT_LABEL);
  });
  it("FAIRNESS: only onboarding behaviour and outcomes are stored — no age, gender, college or other personal attributes", () => {
    const allowed = new Set(["id", "name", "department", "designation", "joined_on", "years_in_role", "mentor_opt_in", ...BEHAVIOUR_FIELDS, ...OUTCOME_FIELDS]);
    for (const p of PAST_COHORT) expect(Object.keys(p).filter((k) => !allowed.has(k)), p.id).toEqual([]);
    const sql = readFileSync("supabase/migrations/027_past_cohort.sql", "utf8");
    const columns = /create table if not exists past_cohort \(([\s\S]+?)\n\);/.exec(sql)![1].replace(/--.*$/gm, "");
    expect(columns).not.toMatch(/\b(age|gender|sex|college|university|religion|caste|marital|birth)\b/i);
  });
  it("migration 027 and schema.sql load exactly the same rows (the nightly reset leaves them alone)", { timeout: 120_000 }, async () => {
    const db = await testDb();
    const { rows } = await db.query<Record<string, unknown>>("select * from past_cohort order by id");
    expect(rows).toHaveLength(60);
    const norm = (r: Record<string, unknown>) => ({ ...r, joined_on: String(r.joined_on instanceof Date ? r.joined_on.toISOString().slice(0, 10) : r.joined_on), years_in_role: Number(r.years_in_role) });
    expect(rows.map(norm)).toEqual(PAST_COHORT.map((p) => ({ ...p })));
    const { rows: label } = await db.query<{ c: string }>("select obj_description('past_cohort'::regclass) as c");
    expect(label[0].c).toMatch(/^Fictional earlier cohort \(demo data\)/);
  });
});

describe("success patterns (code, not AI)", () => {
  it("lift, sample sizes and rates on a fixed dataset", () => {
    const ps = successPatterns(fixed());
    const p = ps.find((x) => x.id === "technology:shadow_by_25")!;
    expect(p).toMatchObject({ scope: "Technology", n: 10, nWith: 5, nWithout: 5, pWith: 80, pWithout: 20, lift: 4 });
    expect(ps.find((x) => x.id === "all:shadow_by_25")).toMatchObject({ lift: 4, n: 10 });
    expect(patternSentence(p)).toBe("Past Technology joiners who finished shadowing by Day 25 onboarded well 80% of the time, vs 20% of those who didn't: 4× (5 vs 5 joiners). Correlation, not proof.");
    // Behaviours everyone (or no one) did have no comparison: never shown.
    expect(ps.some((x) => x.behaviour === "posh_week1")).toBe(false);
  });
  it("on the demo cohort: every pattern has a lift ≥ 1.3, enough people on both sides, and says it's a correlation", () => {
    const ps = successPatterns();
    expect(ps.length).toBeGreaterThan(5);
    for (const p of ps) {
      expect(p.lift).toBeGreaterThanOrEqual(1.3);
      expect(p.nWith).toBeGreaterThanOrEqual(4);
      expect(p.nWithout).toBeGreaterThanOrEqual(3);
      expect(patternSentence(p)).toMatch(/Correlation, not proof\.$/);
    }
    expect(ps.map((p) => p.lift)).toEqual([...ps.map((p) => p.lift)].sort((a, b) => b - a));
  });
  it("the validator keeps an AI sentence only if every number is a computed stat", () => {
    const p = successPatterns(fixed()).find((x) => x.id === "technology:shadow_by_25")!;
    expect(validPatternSentence("Technology joiners who finished shadowing by Day 25 did well 80% of the time vs 20% (5 vs 5 people): a correlation, not proof.", p)).toBe(true);
    expect(validPatternSentence("Technology joiners who finished shadowing by Day 25 did well 85% of the time vs 20% (5 vs 5 people): a correlation, not proof.", p)).toBe(false);
    expect(validPatternSentence("Technology joiners who finished shadowing by Day 25 did 4.5× better (5 vs 5 people): a correlation, not proof.", p)).toBe(false);
    expect(validPatternSentence("Technology joiners who finished shadowing by Day 25 did well 80% of the time vs 20% (5 vs 5 people), so shadowing causes success.", p)).toBe(false);
    expect(validPatternSentence("Shadowing early helps a lot: a correlation, not proof, and most people should do it.", p)).toBe(false); // no sample size
  });
  it("HR's plain-English rewording: wrong numbers are rejected and the rules sentence stays; offline changes nothing", async () => {
    const ps = successPatterns();
    const llm = fakeLlm(() => ({ items: ps.map((p, i) => ({ id: p.id, text: i === 0 ? `Joiners like this did well ${p.pWith}% vs ${p.pWithout}% (${p.nWith} vs ${p.nWithout} people): a correlation, not proof.` : `Joiners did well 99% of the time (${p.nWith} people): a correlation, not proof.` })) }));
    const r = await explainPatterns({ actorId: "emp_meera" }, store, llm);
    expect(r).toMatchObject({ written: 1, rejected: ps.length - 1 });
    const v = await learningView({ actorId: "emp_meera" }, store);
    expect(v.patterns!.filter((p) => p.source === "llm").map((p) => p.id)).toEqual([ps[0].id]);
    expect(v.patterns![1].sentence).toBe(patternSentence(ps[1]));
    expect(await explainPatterns({ actorId: "emp_meera" }, memoryStore(freshMemory()), OFFLINE)).toMatchObject({ written: 0, offline: true });
    await expect(explainPatterns({ actorId: "emp_rahul" }, store, llm)).rejects.toThrow(/Only HR/);
  });
});

describe("mentor suggestions", () => {
  it("opt-in only, still here and onboarded well, same role ranked first — and personal attributes change nothing", () => {
    const priya = person("emp_priya");
    const ms = suggestMentors(priya, fixed());
    expect(ms.map((m) => m.id)).toEqual(["t_1", "t_3", "t_5"]); // t_0 opted out, t_4 did badly; same role (Product Engineer) first
    expect(ms[0].sameRole).toBe(true);
    expect(ms.every((m) => fixed().find((p) => p.id === m.id)!.mentor_opt_in)).toBe(true);
    const withAttrs = fixed().map((p, i) => ({ ...p, age: 20 + i, gender: i % 2 ? "x" : "y", college: `College ${i}` }) as PastJoiner);
    expect(suggestMentors(priya, withAttrs).map((m) => m.id)).toEqual(ms.map((m) => m.id));
    expect(ms[0].reason).not.toMatch(/\d\/5|%|review|score/i);
  });
  it("on the demo cohort, every suggestion is opted in and in the joiner's department", () => {
    for (const j of seed.employees.filter((e) => e.role === "joiner"))
      for (const m of suggestMentors(j)) {
        const p = PAST_COHORT.find((x) => x.id === m.id)!;
        expect(p.mentor_opt_in && p.retained_12m && p.department === j.department, `${j.id} ${m.id}`).toBe(true);
      }
  });
  it("Priya's view hides scores and reviews; her manager sees the reason only; HR sees the numbers; a buddy sees nothing", async () => {
    const joiner = (await learningView({ actorId: "emp_priya" }, store)).joiners;
    expect(joiner).toHaveLength(1);
    const m = joiner[0].mentors[0] as Record<string, unknown>;
    expect(Object.keys(m).sort()).toEqual(["designation", "id", "label", "name"]);
    expect(m.label).toBe("mentor");
    expect(joiner[0].readiness).toBeNull();
    const mgr = (await learningView({ actorId: "emp_neha" }, store)).joiners.find((j) => j.id === "emp_priya")!;
    expect(mgr.mentors[0]).toHaveProperty("reason");
    expect(mgr.mentors[0]).not.toHaveProperty("hr");
    const hr = (await learningView({ actorId: "emp_meera" }, store)).joiners.find((j) => j.id === "emp_priya")!;
    expect(hr.mentors[0]).toHaveProperty("hr.review_rating");
    expect((await learningView({ actorId: "emp_karan" }, store)).joiners).toEqual([]);
  });
  it("Book shadowing session: the manager's click books it through the meetings engine, with no proposal added", async () => {
    const before = (await store.all<Nudge>("nudges")).length;
    const mentor = (await learningView({ actorId: "emp_neha" }, store)).joiners.find((j) => j.id === "emp_priya")!.mentors[0];
    await expect(bookShadowing({ actorId: "emp_rahul", joinerId: "emp_priya", mentorId: mentor.id }, store)).rejects.toThrow(/manager/);
    const r = await bookShadowing({ actorId: "emp_neha", joinerId: "emp_priya", mentorId: mentor.id }, store);
    expect(r.meeting).toMatchObject({ id: shadowingMeetingId("emp_priya"), kind: "shadowing", task_id: "emp_priya__role_shadowing", status: "scheduled" });
    expect(r.meeting.date > seed.today).toBe(true);
    expect((await store.all<Meeting>("meetings")).some((m) => m.id === shadowingMeetingId("emp_priya"))).toBe(true);
    expect((await store.all<Nudge>("nudges")).length).toBe(before);
    const ev = (await store.all<AppEvent>("events")).find((e) => e.action === "shadowing.booked")!;
    expect(ev.actor).toBe("emp_neha");
    await expect(bookShadowing({ actorId: "emp_neha", joinerId: "emp_priya", mentorId: mentor.id }, store)).rejects.toThrow(/Already booked/);
    expect((await learningView({ actorId: "emp_priya" }, store)).joiners[0].shadowing).not.toBeNull();
  });
  it("the practice checklist comes from the department's patterns, each with its source", () => {
    const c = practiceChecklist("Technology");
    expect(c.length).toBeGreaterThan(2);
    for (const s of c) expect(successPatterns().some((p) => p.id === s.source.id)).toBe(true);
  });
});

describe("adaptive learning: the new 'behind a pattern' rule", () => {
  const inputFor = (id: string, patch: Partial<RecInput> = {}): RecInput => ({ joiner: person(id), employees: seed.employees, today: seed.today, tasks: seed.tasks, activities: seed.activities, documents: seed.documents, attempts: [], pulses: seed.pulses, feedback: seed.feedback, ...patch });
  it("adds the step that worked for past joiners with a Why naming the pattern and its sample size, lowest priority, max 3", () => {
    // Shadowing not started by Day 20: a Customer Success joiner on Day 21 with nothing else to recommend.
    const kabir = { ...person("emp_kabir"), joining_date: "2026-12-02" };
    const tasks: Task[] = seed.tasks.map((t) => (t.employee_id === "emp_kabir" ? { ...t, status: t.id.endsWith("__role_shadowing") ? "not_started" : "completed" } : t));
    const base: RecInput = { ...inputFor("emp_kabir"), joiner: kabir, employees: seed.employees.map((e) => (e.id === "emp_kabir" ? kabir : e)), tasks, pulses: [], feedback: [] };
    expect(behindPattern(kabir, tasks, seed.today)?.pattern.behaviour).toBe("shadow_by_25");
    const without = recommendFor(base);
    const withRule = recommendFor({ ...base, pastCohort: PAST_COHORT });
    expect(withRule.map((x) => x.id).slice(0, without.length)).toEqual(without.map((x) => x.id)); // existing order kept
    const r = withRule.find((x) => x.title === "Role Shadowing & Guided Practice")!;
    expect(r.title).toBe("Role Shadowing & Guided Practice");
    // The Customer Success pattern (5 vs 7 people) is an early signal: the company-wide one (30 vs 30) drives it.
    expect(r.why).toBe("Past joiners who finished shadowing by Day 25 onboarded well 67% vs 33% (30 vs 30 joiners); you're on Day 21.");
    expect(r.why_manager).toMatch(/Kabir is on Day 21/);
    expect(withRule.length).toBeLessThanOrEqual(RECOMMEND.MAX_ITEMS);
  });
  it("never pushes out an existing item: with 3 already, nothing is added", () => {
    for (const id of ["emp_aarav", "emp_priya", "emp_rohan", "emp_sneha", "emp_kabir"]) {
      const without = recommendFor(inputFor(id));
      const withRule = recommendFor(inputFor(id, { pastCohort: PAST_COHORT }));
      expect(withRule.map((x) => x.id).slice(0, without.length), id).toEqual(without.map((x) => x.id));
      if (without.length === RECOMMEND.MAX_ITEMS) expect(withRule.map((x) => x.id), id).toEqual(without.map((x) => x.id));
    }
  });
  it("no pattern behind → nothing new", () => {
    const tasks = seed.tasks.map((t) => (t.employee_id === "emp_aarav" ? { ...t, status: "completed" as const } : t));
    expect(behindPattern(person("emp_aarav"), tasks, seed.today)).toBeNull();
  });
  it("the server passes the cohort in, so the rule runs in the app", async () => {
    const res = await recommendations({ actorId: "emp_ananya" }, store, OFFLINE);
    expect(Object.keys(res.byJoiner)).toContain("emp_sneha");
    expect(res.byJoiner.emp_sneha.length).toBeLessThanOrEqual(RECOMMEND.MAX_ITEMS);
  });
});

describe("go-live readiness (Day 30): an estimate; the manager decides", () => {
  it("the score is built from the signals and shown with them", () => {
    expect(readinessScore({ mandatoryShare: 1, checkAvg: 100, shadowingDone: true, managerFeedback: true, survey30: 5 })).toBe(100);
    expect(readinessScore({ mandatoryShare: 0.5, checkAvg: null, shadowingDone: false, managerFeedback: false, survey30: null })).toBe(15);
    const rohan = goLiveReadiness(person("emp_rohan"), seed.tasks, seed.quiz_attempts, seed.feedback);
    expect(rohan.signals.map((s) => s.label)).toEqual(["Mandatory items done by Day 30", "Knowledge checks (average)", "Role shadowing", "Manager feedback", "30-day survey"]);
    expect(rohan).toMatchObject({ verdict: "ready", steps: [], extendDays: 0 });
    expect(rohan.wentLive).not.toBeNull();
    const sneha = goLiveReadiness(person("emp_sneha"), seed.tasks, seed.quiz_attempts, seed.feedback);
    expect(sneha.verdict).toBe("extend");
    expect(sneha.extendDays).toBeGreaterThanOrEqual(5);
    expect(sneha.steps.length).toBeGreaterThan(0);
  });
  it("only the joiner's manager decides: approve completes go-live, extend moves it — never automatic", async () => {
    const aaravTask = () => store.all<Task>("tasks").then((ts) => ts.find((t) => t.id === "emp_aarav__go_live")!);
    const before = await aaravTask();
    await expect(decideGoLive({ actorId: "emp_meera", joinerId: "emp_aarav", decision: "approve" }, store)).rejects.toThrow(/manager decides/);
    await expect(decideGoLive({ actorId: "emp_aarav", joinerId: "emp_aarav", decision: "approve" }, store)).rejects.toThrow(/manager decides/);
    const ext = await decideGoLive({ actorId: "emp_rahul", joinerId: "emp_aarav", decision: "extend", days: 10 }, store);
    expect(ext).toMatchObject({ decision: "extended", days: 10 });
    expect((await aaravTask()).due_date > before.due_date).toBe(true);
    const ok = await decideGoLive({ actorId: "emp_rahul", joinerId: "emp_aarav", decision: "approve" }, store);
    expect(ok.decision).toBe("approved");
    expect((await aaravTask()).status).toBe("completed");
    const evs = (await store.all<AppEvent>("events")).filter((e) => e.action.startsWith("golive."));
    expect(evs.map((e) => [e.action, e.actor]).sort()).toEqual([["golive.approved", "emp_rahul"], ["golive.extended", "emp_rahul"]]);
    expect((evs.find((e) => e.action === "golive.approved")!.after as { signals: string[] }).signals.length).toBe(5);
    await expect(decideGoLive({ actorId: "emp_rahul", joinerId: "emp_aarav", decision: "approve" }, store)).rejects.toThrow(/already live/);
  });
  it("the agents never decide go-live: the reset's run leaves every go-live task as seeded", async () => {
    await runAgents({ trigger: "demo_reset", actorId: "system" }, store, OFFLINE);
    const ts = await store.all<Task>("tasks");
    for (const t of seed.tasks.filter((x) => x.id.endsWith("__go_live"))) expect(ts.find((x) => x.id === t.id)!.status).toBe(t.status);
    expect((await store.all<AppEvent>("events")).some((e) => e.action.startsWith("golive."))).toBe(false);
  });
});

describe("journey-map tips from the past cohort", () => {
  it("each joiner's tip comes from their department's strongest pattern, with the numbers and the label", () => {
    for (const j of seed.employees.filter((e) => e.role === "joiner")) {
      const t = mapTip(j.designation, j.department);
      expect(t.source, j.id).toBe("pattern");
      expect(t.text).toBe(patternTip(j.department)!.text);
      expect(t.from).toMatch(/^Fictional earlier cohort \(demo data\) · correlation, not proof$/);
    }
  });
  it("no pattern for the department → the curated tip", () => {
    expect(mapTip("Analyst", "Finance", [])).toEqual({ ...ROLE_TIPS.at(-1)!.tip, source: "curated" });
    expect(mapTip("Software Engineer", "Technology", [])).toMatchObject({ source: "curated" });
  });
});

describe("the AI learning plan for Job-Specific Training", () => {
  const doc = learningDoc(person("emp_priya"), seed.documents)!;
  const items = pathItems(doc);
  const goodPlan = () => ({
    topics: items.slice(0, 4).map((i) => ({ title: `Learn: ${i.section}`, section: i.section })),
    questions: [
      { q: "How many approvals does a pull request need?", options: ["Two", "One", "Three", "None"], answer: 0, explanation: "Week 1–2 norms.", source: { doc_id: doc.id, section: "Week 1–2", quote: "two approvals, small PRs, tests required" } },
      { q: "What do you ship in your first week?", options: ["A starter PR", "A feature", "A design", "Nothing"], answer: 0, explanation: "Week 1 says so.", source: { doc_id: doc.id, section: "Week 1", quote: "ship a starter PR" } },
    ],
  });
  it("the rules plan follows the approved learning path in order, a resource per topic, with a pre-written check", () => {
    const p = rulesPlan(person("emp_priya"), doc);
    expect(p.topics.map((t) => t.section)).toEqual(items.map((i) => i.section));
    for (const t of p.topics) expect(t.resource).toEqual({ doc_id: doc.id, title: doc.title, section: t.section });
    expect(p.questions.length).toBeGreaterThanOrEqual(2);
    expect(p.generated_by).toBe("rules");
  });
  it("the validator rejects topics that aren't in the document and ungrounded questions", () => {
    expect(validatePlan(goodPlan(), person("emp_priya"), doc)).not.toBeNull();
    expect(validatePlan({ ...goodPlan(), topics: [...goodPlan().topics, { title: "Kubernetes", section: "Week 9" }] }, person("emp_priya"), doc)).toBeNull();
    expect(validatePlan({ ...goodPlan(), questions: goodPlan().questions.map((q) => ({ ...q, source: { ...q.source, quote: "words that are not in the document at all" } })) }, person("emp_priya"), doc)).toBeNull();
  });
  it("generated on demand and saved: AI plan when the second check passes; the pre-written check when it fails", async () => {
    const llm = fakeLlm((sys) => (sys === PLAN_SYSTEM_PROMPT ? goodPlan() : {}));
    const pass = fakeLlm(() => ({ verdict: "pass", reason: "ok" }));
    const a = await generateLearningPlan({ actorId: "emp_priya", joinerId: "emp_priya" }, store, llm, pass);
    expect(a.plan).toMatchObject({ generated_by: "llm", saved: true, review: { verdict: "pass" } });
    expect(a.plan!.questions[0]).not.toHaveProperty("answer");
    expect(pass.calls).toBe(1);
    const fail = fakeLlm(() => ({ verdict: "fail", reason: "two options defensible" }));
    const b = await generateLearningPlan({ actorId: "emp_neha", joinerId: "emp_priya" }, store, llm, fail);
    expect(b.plan!.review!.verdict).toBe("fail");
    expect(b.plan!.questions.map((q) => q.id)).toEqual(rulesPlan(person("emp_priya"), doc).questions.map((q) => q.id));
    expect((await store.all("learning_plans")).length).toBe(1);
    const g = await gradePlanCheck({ actorId: "emp_priya", joinerId: "emp_priya", answers: [0, 0, 0] }, store);
    expect(g.total).toBe(b.plan!.questions.length);
  });
  it("without an LLM: the rules plan is saved, with an 'AI offline' reason; the seeded joiners see the rules plan unsaved", async () => {
    const v = await learningView({ actorId: "emp_aarav" }, store);
    expect(v.joiners[0].plan).toMatchObject({ generated_by: "rules", saved: false });
    const r = await generateLearningPlan({ actorId: "emp_aarav", joinerId: "emp_aarav" }, store, OFFLINE, OFFLINE);
    expect(r.reason).toMatch(/AI offline/);
    expect(r.plan).toMatchObject({ generated_by: "rules", saved: true });
    await expect(generateLearningPlan({ actorId: "emp_karan", joinerId: "emp_priya" }, store, OFFLINE, OFFLINE)).rejects.toThrow(/Only the joiner/);
  });
});

describe("the AI column and the AI-did-this card", () => {
  it("Role Shadowing, Go-Live and Job-Specific Training are live; Functional Business Overview isn't (no AI summary + check yet)", () => {
    for (const k of ["role_shadowing", "go_live", "job_training"]) expect(liveAiKeys(), k).toContain(k);
    expect(liveAiKeys()).not.toContain("functional_overview");
    expect(PLAN_AI.job_training.ai).toMatch(/learning plan/);
    expect(liveAiKeys()).toHaveLength(17);
  });
  it("counts mentor suggestions, learning plans (real time) and readiness assessments at their listed minutes", () => {
    const w = summariseWork({ today: "2026-12-23", realToday: "2026-12-31", viewerId: "emp_meera", nudges: [], events: [], quizAttempts: [], anonQuestions: [], aiCalls: [], scenarios: [], runBands: {}, learning: { mentorSuggestions: 3, readinessAssessments: 2, plans: [{ created_at: "2026-12-30T10:00:00Z" }, { created_at: "2026-11-01T10:00:00Z" }] } });
    expect([w.counts.mentor_suggestion, w.counts.learning_plan, w.counts.readiness]).toEqual([3, 1, 2]);
    expect(w.minutes).toBe(3 * MINUTES_PER_TASK.mentor_suggestion + MINUTES_PER_TASK.learning_plan + 2 * MINUTES_PER_TASK.readiness);
    expect(workAssumptions().join("\n")).toMatch(/mentor in the same role.*15 min[\s\S]*learning plan.*45 min[\s\S]*go-live evidence: 20 min/);
  });
  it("on the seed: 3 joiners with a mentor suggestion (shadowing open) and 2 open readiness assessments", () => {
    expect(learningWork(seed.employees, seed.tasks, seed.today)).toEqual({ mentorSuggestions: 3, readinessAssessments: 2 });
  });
});

describe("the seed is unchanged", () => {
  it("75/45/90/35/60, and the reset's agent run makes the same 14 proposals with no LLM call", async () => {
    for (const [id, pct] of Object.entries(EXPECTED_PROGRESS)) expect(progress(seed.tasks.filter((t) => t.employee_id === id))).toBe(pct);
    const learningCalls: string[] = [];
    const llm = fakeLlm((sys) => (/learning path|second check|statistic about past joiners/i.test(sys) && learningCalls.push(sys), {}));
    const r = await runAgents({ trigger: "demo_reset", actorId: "system" }, store, llm);
    expect(r.created).toBe(14);
    expect(learningCalls).toEqual([]); // no past-cohort LLM call on the reset
    expect((await store.all("learning_plans")).length).toBe(0);
    expect((await loadSnapshot(store)).meetings.some((m) => m.kind === "shadowing")).toBe(false);
  });
});

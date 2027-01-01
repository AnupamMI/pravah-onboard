// The HRMS connector (adapters, auth, validation, the right template, the reset), morning briefs and the
// polish check, skip-level visibility, anonymous CEO-cohort questions, the business overview check, the pack's
// welcome-email strategy, the new card counts, fallbacks without an LLM, and the seed unchanged.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { COHORT_QUESTIONS } from "@/data/cohortSeed";
import { buildSeed } from "@/data/seed";
import { demoSeed } from "@/data/seedPayload";
import { skipLevelOf } from "@/data/skipLevel";
import type { ChatMessage, LlmProvider } from "@/lib/assistant/llm-types";
import { checkPolish, hrBrief, joinerBrief, managerBrief, SKIP_LEVEL_JOINER_NOTE, skipLevelBrief, type BriefData } from "@/lib/briefs";
import { checkThemes, keywordThemes, redactNames } from "@/lib/cohort";
import { ADAPTERS, HRMS_SECRET_ENV, normaliseDate, normaliseDepartment, SAMPLE_EVENTS, secretMatches, toStandard } from "@/lib/hrms";
import { liveAiKeys, PLAN_AI } from "@/lib/planAi";
import { rulesWelcomeShort } from "@/lib/prejoinPack";
import { progress } from "@/lib/rules";
import type { Employee, Task } from "@/lib/types";
import { EXTRA_MINUTES, extraAssumptions, summariseWork } from "@/lib/workSaved";
import fixture from "./__fixtures__/seedProposals.json";
import { POST as webhook } from "@/app/api/integrations/hrms/new-hire/route";
import { setClock } from "./server/actions";
import { runAgents } from "./server/agents";
import { myMorningBrief, sendBriefToMe, skipLevelList, skipLevelPoints, skipLevelStatus } from "./server/briefs";
import { checkSummary, overviewSummary, overviewView, rulesSummary, startOverviewCheck, submitOverviewCheck } from "./server/businessOverview";
import { askCohort, cohortView, groupCohort } from "./server/cohort";
import { ingestNewHire, simulateNewHire } from "./server/hrms";
import { approveDraft, generatePack } from "./server/prejoinPack";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "./server/store";
import { managerWorkSaved, workSaved } from "./server/workSaved";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "No LLM key set", chat: () => Promise.reject(new Error("off")) };
/** A fake LLM that answers with `reply(messages)` and records every call. */
function fake(reply: (m: ChatMessage[]) => string, calls: ChatMessage[][] = []): LlmProvider {
  return { name: "groq", model: "fake-model", available: true, reason: null, chat: async (m: ChatMessage[]) => (calls.push(m), { content: reply(m), model: "fake-model" }) } as unknown as LlmProvider;
}
const seed = buildSeed();
let store: Store;
beforeEach(() => {
  store = memoryStore(freshMemory());
});
const data = async (): Promise<BriefData> => {
  const snap = await loadSnapshot(store);
  return { today: snap.today, employees: snap.employees, tasks: snap.tasks, feedback: snap.feedback, nudges: snap.nudges, meetings: snap.meetings ?? [], pulses: snap.pulses, attempts: snap.quiz_attempts, drafts: await store.all("ai_drafts") };
};
const person = (id: string) => seed.employees.find((e) => e.id === id)!;

describe("HRMS adapters: each platform's field names → one standard payload", () => {
  it("maps the Keka, Darwinbox, greytHR and BambooHR samples, with their date formats", () => {
    const out = Object.fromEntries(Object.entries(SAMPLE_EVENTS).map(([p, raw]) => [p, toStandard(p as keyof typeof SAMPLE_EVENTS, raw)]));
    expect(out.keka).toEqual({ ok: true, hire: { externalId: "KEKA-1042", name: "Tara Fernandes", email: "tara.fernandes@acevector.example", department: "Engineering", designation: "Software Engineer", manager: "rahul@acevector.example", joiningDate: "2027-01-11", location: "Bengaluru" } });
    expect(out.darwinbox).toMatchObject({ ok: true, hire: { name: "Ishaan Bose", email: "ishaan.bose@acevector.example", department: "Customer Success", designation: "CS Associate", manager: "vikram@acevector.example", joiningDate: "2027-01-11", location: "Gurugram" } });
    expect(out.greythr).toMatchObject({ ok: true, hire: { name: "Meher Kulkarni", department: "Human Resources", designation: "Talent Acquisition Associate", manager: "Ananya Sharma", joiningDate: "2027-01-11" } });
    expect(out.bamboohr).toMatchObject({ ok: true, hire: { externalId: "BHR-88", name: "Aditya Rao", email: "aditya.rao@acevector.example", designation: "Associate Product Manager", manager: "kavya@acevector.example", joiningDate: "2027-01-11" } });
    expect(Object.keys(ADAPTERS).sort()).toEqual(["bamboohr", "darwinbox", "greythr", "keka", "standard"]);
    expect([normaliseDate("11-01-2027"), normaliseDate("11/1/2027"), normaliseDate("11 Jan 2027"), normaliseDate("2027-01-11T00:00:00Z")]).toEqual(Array(4).fill("2027-01-11"));
    expect([normaliseDepartment("Engineering"), normaliseDepartment("Human Resources"), normaliseDepartment("Customer Support"), normaliseDepartment("Product")]).toEqual(["Technology", "HR", "Customer Success", "Product"]);
  });
  it("rejects a bad payload with the field errors", () => {
    const r = toStandard("keka", { ...SAMPLE_EVENTS.keka, email: "not-an-email", dateOfJoining: "someday" });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.errors.join(" ")).toMatch(/email.*not valid[\s\S]*joiningDate must be YYYY-MM-DD/);
    expect(toStandard("bamboohr", { firstName: "A" }).ok).toBe(false);
    expect(toStandard("standard", "nonsense").ok).toBe(false);
  });
});

describe("the webhook: shared secret, then validation (nothing written on a bad request)", () => {
  const prev = process.env[HRMS_SECRET_ENV];
  afterEach(() => {
    if (prev === undefined) delete process.env[HRMS_SECRET_ENV];
    else process.env[HRMS_SECRET_ENV] = prev;
  });
  const call = (body: unknown, headers: Record<string, string> = {}, platform = "keka") =>
    webhook(new Request(`http://x/api/integrations/hrms/new-hire?platform=${platform}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }));
  it("503 until the secret is configured; 401 for a missing or wrong secret; 400 for a bad platform, JSON or payload", async () => {
    delete process.env[HRMS_SECRET_ENV];
    expect((await call(SAMPLE_EVENTS.keka, { "x-hrms-secret": "anything" })).status).toBe(503);
    process.env[HRMS_SECRET_ENV] = "test-secret-value";
    expect((await call(SAMPLE_EVENTS.keka)).status).toBe(401);
    const wrong = await call(SAMPLE_EVENTS.keka, { "x-hrms-secret": "nope" });
    expect(wrong.status).toBe(401);
    expect(JSON.stringify(await wrong.json())).not.toContain("test-secret-value");
    expect((await call(SAMPLE_EVENTS.keka, { "x-hrms-secret": "test-secret-value" }, "workday")).status).toBe(400);
    expect((await call("{not json", { "x-hrms-secret": "test-secret-value" })).status).toBe(400);
    const bad = await call({ ...SAMPLE_EVENTS.keka, email: "x" }, { "x-hrms-secret": "test-secret-value" });
    expect(bad.status).toBe(400);
    expect((await bad.json()).issues.join(" ")).toMatch(/email/);
  });
  it("the comparison is constant-time and never matches an empty secret", () => {
    expect(secretMatches("a", "a")).toBe(true);
    expect(secretMatches("a", "b")).toBe(false);
    expect(secretMatches("", "")).toBe(false);
    expect(secretMatches(null, "a")).toBe(false);
    expect(readFileSync("src/app/api/integrations/hrms/new-hire/route.ts", "utf8")).not.toMatch(/console\.(log|error)\([^)]*(secret|expected)/i);
  });
});

describe("a new-hire event: the add-joiner path, the right template, the pack, meetings, the steps", () => {
  it("Keka (Engineering → Technology): Technology plan, pack drafts, meetings, steps shown", async () => {
    const ev = await ingestNewHire({ platform: "keka", raw: SAMPLE_EVENTS.keka }, store, { llm: OFFLINE, runAgents: false });
    expect(ev.status).toBe("done");
    const tara = (await store.all<Employee>("employees")).find((e) => e.id === ev.joiner_id)!;
    expect(tara).toMatchObject({ name: "Tara Fernandes", department: "Technology", designation: "Software Engineer", manager_id: "emp_rahul", buddy_id: "emp_karan", joining_date: "2027-01-11", demo_added: true });
    const tasks = (await store.all<Task>("tasks")).filter((t) => t.employee_id === tara.id);
    expect(tasks).toHaveLength(22);
    expect(tasks.every((t) => t.id.startsWith(`${tara.id}__`))).toBe(true);
    expect(ev.steps.map((s) => s.step)).toEqual(["Received", "Manager & buddy", "Joiner created", "Plan", "Pre-joining pack", "Meetings"]);
    expect(ev.steps.every((s) => s.ok)).toBe(true);
    expect(ev.steps.find((s) => s.step === "Plan")!.detail).toMatch(/“Technology 90-day plan” matched by department \+ designation: 22 dated tasks/);
    expect(ev.steps.find((s) => s.step === "Pre-joining pack")!.detail).toMatch(/6 drafts .*written by the rules — No LLM key set/);
    expect((await store.all<{ joiner_id: string }>("ai_drafts")).filter((d) => d.joiner_id === tara.id)).toHaveLength(6);
    expect((await store.all<{ joiner_id: string }>("meetings")).filter((m) => m.joiner_id === tara.id).length).toBeGreaterThan(3);
    expect(await store.all("hrms_events")).toHaveLength(1);
  });
  it("greytHR (Human Resources) → the HR plan; BambooHR (Associate Product Manager) → the Product plan", async () => {
    const hr = await ingestNewHire({ platform: "greythr", raw: SAMPLE_EVENTS.greythr }, store, { llm: OFFLINE, runAgents: false });
    expect(hr.steps.find((s) => s.step === "Plan")!.detail).toMatch(/HR 90-day plan.*26 dated tasks/);
    const pm = await ingestNewHire({ platform: "bamboohr", raw: SAMPLE_EVENTS.bamboohr }, store, { llm: OFFLINE, runAgents: false });
    expect(pm.steps.find((s) => s.step === "Plan")!.detail).toMatch(/Product 90-day plan.*26 dated tasks/);
  });
  it("an unknown manager fails with the steps recorded; a duplicate name is refused", async () => {
    await expect(ingestNewHire({ platform: "standard", raw: { name: "Zoya Khan", email: "zoya@acevector.example", department: "Operations", designation: "Analyst", manager: "nobody@example.com", joiningDate: "2027-01-11", location: "Pune" } }, store, { llm: OFFLINE, runAgents: false })).rejects.toThrow(/No manager matches/);
    const [failed] = await store.all<{ status: string; steps: { ok: boolean }[] }>("hrms_events");
    expect(failed.status).toBe("failed");
    expect(failed.steps.at(-1)!.ok).toBe(false);
    await ingestNewHire({ platform: "keka", raw: SAMPLE_EVENTS.keka }, store, { llm: OFFLINE, runAgents: false });
    await expect(ingestNewHire({ platform: "keka", raw: SAMPLE_EVENTS.keka }, store, { llm: OFFLINE, runAgents: false })).rejects.toThrow(/already exists/);
  });
  it("Simulate new hire (HR only, no secret needed): joins 12 days from today, the Coordinator runs; the reset removes it all", async () => {
    await expect(simulateNewHire({ actorId: "emp_ananya" }, store)).rejects.toThrow(/Only HR/);
    const ev = await simulateNewHire({ actorId: "emp_meera" }, store, { llm: OFFLINE });
    expect(ev.simulated).toBe(true);
    expect((ev.payload as { joiningDate: string }).joiningDate).toBe("2027-01-04");
    expect(ev.steps.at(-1)!.step).toBe("Agents");
    const second = await simulateNewHire({ actorId: "emp_meera" }, store, { llm: OFFLINE, runAgents: false });
    expect(second.platform).toBe("darwinbox"); // the next sample
    await store.resetDemo(demoSeed());
    const people = await store.all<Employee>("employees");
    expect(people.some((e) => e.id === ev.joiner_id || e.id === second.joiner_id)).toBe(false);
    expect(await store.all("hrms_events")).toEqual([]);
    expect(await store.all("ai_briefs")).toEqual([]);
    expect(await store.all("cohort_questions")).toHaveLength(COHORT_QUESTIONS.length);
    const sql = readFileSync("supabase/migrations/029_hrms_briefs_cohort.sql", "utf8");
    expect(sql).toMatch(/truncate hrms_events, cohort_questions, ai_briefs, reward_events,/);
    expect(sql).not.toMatch(/truncate[^;]*doc_summaries/);
  });
});

describe("morning briefs by role: rules build every item; the AI may only polish the wording", () => {
  it("joiner: their 2 things today (overdue first); manager: decisions waiting, joiners who need them; HR: risks, bottlenecks, wins", async () => {
    await runAgents({ trigger: "demo_reset", actorId: "system" }, store, OFFLINE);
    const d = await data();
    const sneha = joinerBrief(d, person("emp_sneha"));
    expect(sneha.sections[0].title).toBe("Your 2 things today");
    expect(sneha.sections[0].items).toHaveLength(2);
    expect(sneha.sections[0].items[0]).toMatch(/\d+ days? overdue$/);
    expect(sneha.sections.at(-1)!.items[0]).toBe("35% of your onboarding plan done.");
    const ananya = managerBrief(d, person("emp_ananya"));
    expect(ananya.sections.map((s) => s.title).slice(0, 2)).toEqual(["Decisions waiting", "Joiners who need you"]);
    expect(ananya.sections[0].items[0]).toMatch(/^\d+ proposals? in your approval queue/);
    expect(ananya.sections[1].items.join(" ")).toMatch(/Sneha Iyer: Needs support \(health 20\)/);
    const hr = hrBrief(d, person("emp_meera"));
    expect(hr.subject).toMatch(/^The week in onboarding/);
    expect(hr.sections.map((s) => s.title)).toEqual(["Risks", "Bottlenecks", "Wins"]);
    expect(hr.sections[0].items[0]).toMatch(/^Sneha Iyer: Needs support/);
    expect(hr.sections[2].items[0]).toBe("3 of 5 joiners on track");
  });
  it("the polish check: same items, and every number and name from the rules item", () => {
    const orig = [{ title: "Risks", items: ["Sneha Iyer: Needs support (health 20)", "4 tasks completed in the last 7 days"] }];
    const people = seed.employees;
    expect(checkPolish(orig, { sections: [{ items: ["Sneha Iyer needs support now, health at 20.", "Joiners finished 4 tasks in the last 7 days."] }] }, people).ok).toBe(true);
    expect(checkPolish(orig, { sections: [{ items: ["Sneha Iyer needs support, health 25.", "4 tasks done."] }] }, people)).toMatchObject({ ok: false, reason: "Number 25 isn't in the data" });
    expect(checkPolish(orig, { sections: [{ items: ["Sneha needs support, health 20; ask Pooja.", "4 tasks done."] }] }, people)).toMatchObject({ ok: false, reason: "Mentions Pooja, who isn't in that item" });
    expect(checkPolish(orig, { sections: [{ items: ["Sneha Iyer: support, health 20"] }] }, people)).toMatchObject({ ok: false });
    expect(checkPolish(orig, { sections: [{ items: ["Sneha Iyer needs support.", "4 tasks done."] }] }, people)).toMatchObject({ ok: false, reason: "Dropped the number 20" });
  });
  it("server: offline → the rules wording (saved once per day); a polish that passes is used; one that invents a number isn't", async () => {
    const offline = await myMorningBrief({ actorId: "emp_sneha" }, store, OFFLINE);
    expect([offline.source, offline.reason]).toEqual(["rules", "No LLM key set"]);
    expect(offline.id).toBe("mb_emp_sneha_2026-12-23");
    const good = fake((m) => JSON.stringify({ sections: (JSON.parse(m[1].content as string) as { sections: { title: string; items: string[] }[] }).sections.map((s) => ({ title: s.title, items: s.items.map((i) => `Today: ${i}`) })) }));
    const polished = await myMorningBrief({ actorId: "emp_sneha", refresh: true }, store, good);
    expect(polished.source).toBe("llm");
    expect(polished.content.sections[0].items[0]).toMatch(/^Today: /);
    const liar = fake((m) => JSON.stringify({ sections: (JSON.parse(m[1].content as string) as { sections: { title: string; items: string[] }[] }).sections.map((s) => ({ title: s.title, items: s.items.map(() => "You have 99 things today") })) }));
    const rejected = await myMorningBrief({ actorId: "emp_sneha", refresh: true }, store, liar);
    expect(rejected.source).toBe("rules");
    expect(rejected.reason).toMatch(/Rules wording: Number 99/);
    const sent = await sendBriefToMe({ actorId: "emp_sneha" }, store);
    expect(sent).toMatchObject({ sent: false, note: "Demo — not really sent" });
    expect((await store.all<{ action: string }>("events")).some((e) => e.action === "brief.sent_simulated")).toBe(true);
  });
});

describe("skip-level talking points: the skip-level manager and HR only", () => {
  it("who holds whose conversation (fictional org chart)", async () => {
    expect(["emp_aarav", "emp_priya", "emp_rohan", "emp_sneha", "emp_kabir"].map((id) => skipLevelOf(person(id)))).toEqual(["emp_kavya", "emp_rahul", "emp_kavya", "emp_kavya", "emp_kavya"]);
    expect((await skipLevelList({ actorId: "emp_rahul" }, store)).joiners.map((j) => j.id)).toEqual(["emp_priya"]);
    expect((await skipLevelList({ actorId: "emp_meera" }, store)).joiners).toHaveLength(5);
    await expect(skipLevelList({ actorId: "emp_sneha" }, store)).rejects.toThrow(/skip-level manager and HR/);
  });
  it("a one-page brief from the joiner's data with 4–5 questions; not visible to the joiner or their direct manager", async () => {
    const d = await data();
    const b = skipLevelBrief(d, person("emp_sneha"));
    expect(b.sections.map((s) => s.title)).toEqual(["Progress", "KRAs", "Check results", "Survey themes", "Manager feedback", "Suggested questions"]);
    expect(b.sections[0].items[0]).toMatch(/^35% of the plan done \(expected by now: \d+%\), Day 31 of 90\.$/);
    const qs = b.sections.at(-1)!.items;
    expect(qs.length).toBeGreaterThanOrEqual(4);
    expect(qs.length).toBeLessThanOrEqual(5);
    expect(qs.join(" ")).toMatch(/grow/);
    expect(b.to).toBe("Kavya Rao");
    const saved = await skipLevelPoints({ actorId: "emp_kavya", joinerId: "emp_sneha" }, store, OFFLINE);
    expect(saved.source).toBe("rules");
    await expect(skipLevelPoints({ actorId: "emp_sneha", joinerId: "emp_sneha" }, store, OFFLINE)).rejects.toThrow(/skip-level manager and HR/);
    await expect(skipLevelPoints({ actorId: "emp_ananya", joinerId: "emp_sneha" }, store, OFFLINE)).rejects.toThrow(/skip-level manager and HR/);
    await expect(skipLevelPoints({ actorId: "emp_rahul", joinerId: "emp_sneha" }, store, OFFLINE)).rejects.toThrow(/skip-level manager and HR/);
    expect((await skipLevelPoints({ actorId: "emp_meera", joinerId: "emp_sneha" }, store, OFFLINE)).id).toBe("skl_emp_sneha");
    // The joiner sees only that it's being prepared — no content.
    const status = await skipLevelStatus({ actorId: "emp_sneha" }, store);
    expect(status).toEqual({ prepared: true, note: SKIP_LEVEL_JOINER_NOTE });
    expect(await skipLevelStatus({ actorId: "emp_aarav" }, store)).toEqual({ prepared: false, note: null });
    // ai_briefs is server-only (no anon read), like every Prompt 6 table.
    expect(readFileSync("supabase/migrations/029_hrms_briefs_cohort.sql", "utf8")).toMatch(/revoke all on %I from anon, authenticated/);
  });
});

describe("Week-4 CEO cohort questions: anonymous, grouped into themes with counts", () => {
  const inCohort = async () => (await store.all<Task>("tasks")).filter((t) => t.id.endsWith("__cohort_ceo") && t.status !== "completed").map((t) => t.employee_id);
  it("keyword grouping of the seeded questions (rules fallback)", () => {
    expect(keywordThemes(COHORT_QUESTIONS).map((t) => `${t.label} (${t.count})`)).toEqual(["Career growth (4)", "Product roadmap (3)", "Culture & ways of working (2)"]);
  });
  it("a joiner in the cohort asks: only the text (names redacted) is stored — no person, no event", async () => {
    const [joiner] = await inCohort();
    expect(joiner).toBeTruthy();
    const events = (await store.all("events")).length;
    await askCohort({ actorId: joiner, question: "Will Meera Joshi run more career sessions like this?" }, store);
    const rows = await store.all<Record<string, unknown>>("cohort_questions");
    const mine = rows.find((r) => String(r.question).includes("career sessions"))!;
    expect(mine.question).toBe("Will [name] [name] run more career sessions like this?");
    expect(Object.keys(mine).sort()).toEqual(["created_at", "id", "on_date", "question", "session_id"]);
    expect(JSON.stringify(rows)).not.toContain(joiner);
    expect((await store.all("events")).length).toBe(events);
    // Rohan finished his Week-4 Cohort: not in this cohort.
    expect(await inCohort()).not.toContain("emp_rohan");
    await expect(askCohort({ actorId: "emp_rohan", question: "Is this still open for me?" }, store)).rejects.toThrow(/joiners in this cohort/);
    await expect(askCohort({ actorId: "emp_ananya", question: "A question from a manager?" }, store)).rejects.toThrow(/joiners in this cohort/);
    await expect(askCohort({ actorId: joiner, question: "hi" }, store)).rejects.toThrow(/5–300/);
  });
  it("HR sees themes and counts (keyword offline, AI when it passes the check); managers can't; no names in labels", async () => {
    await expect(cohortView({ actorId: "emp_ananya" }, store)).rejects.toThrow(/CEO and HR/);
    const v = await cohortView({ actorId: "emp_meera" }, store);
    expect([v.total, v.source, v.themes![0].label, v.themes![0].count]).toEqual([9, "rules", "Career growth", 4]);
    const off = await groupCohort({ actorId: "emp_meera" }, store, OFFLINE);
    expect([off.source, off.reason]).toEqual(["rules", "No LLM key set"]);
    const ids = COHORT_QUESTIONS.map((q) => q.id);
    const named = fake(() => JSON.stringify({ themes: [{ label: "Questions for Meera", ids }] }));
    const r1 = await groupCohort({ actorId: "emp_meera" }, store, named);
    expect([r1.source, r1.reason]).toEqual(["rules", "Keyword grouping: A label names a person"]);
    const good = fake(() => JSON.stringify({ themes: [{ label: "Growth & careers", ids: ids.slice(0, 4) }, { label: "Roadmap", ids: ids.slice(4, 7) }, { label: "Culture", ids: ids.slice(7) }] }));
    const r2 = await groupCohort({ actorId: "emp_meera" }, store, good);
    expect(r2.source).toBe("llm");
    expect(r2.themes.map((t) => `${t.label} (${t.count})`)).toEqual(["Growth & careers (4)", "Roadmap (3)", "Culture (2)"]);
    expect((await cohortView({ actorId: "emp_meera" }, store)).source).toBe("llm");
    expect(checkThemes({ themes: [{ label: "All", ids: ids.slice(1) }] }, COHORT_QUESTIONS, seed.employees)).toMatchObject({ ok: false, reason: "1 question(s) left out" });
    expect(checkThemes({ themes: [{ label: "A one", ids }, { label: "B two", ids: [ids[0]] }] }, COHORT_QUESTIONS, seed.employees)).toMatchObject({ ok: false, reason: "A question is in two themes" });
    expect(redactNames("Ask Kabir", seed.employees)).toBe("Ask [name]");
  });
});

describe("Functional Business Overview: summary, check, and the pass verifies the activity", () => {
  it("Kabir's activity is pending in the seed and the five joiners' progress is unchanged", () => {
    const fbo = seed.tasks.find((t) => t.id === "emp_kabir__functional_overview")!;
    expect(fbo.status).toBe("not_started");
    const pct = ["emp_aarav", "emp_priya", "emp_rohan", "emp_sneha", "emp_kabir"].map((id) => progress(seed.tasks.filter((t) => t.employee_id === id)));
    expect(pct).toEqual([75, 45, 90, 35, 60]);
    expect(seed.documents.find((d) => d.id === "doc_business")!.title).toBe("How AceVector's business and products fit together");
  });
  it("the summary: rules offline; an AI summary is used only if its numbers are the document's and the second model passes it", async () => {
    const off = await overviewSummary(store, OFFLINE, OFFLINE);
    expect(off.source).toBe("rules");
    expect(off.summary).toMatch(/^What we do: AceVector builds software/);
    expect(off.summary.split("\n")).toHaveLength(8);
    const doc = seed.documents.find((d) => d.id === "doc_business")!;
    expect(checkSummary(`${rulesSummary(doc)} About 85% of revenue is renewals.`, doc)).toMatchObject({ ok: false, reason: "Number 85 isn't in the document" });
    const fresh = memoryStore(freshMemory());
    const text = "AceVector sells three products — Hire, Onboard and Assist — to around 400 companies with 200 to 2,000 employees. Product decides what to build, Technology builds it, Customer Success renews customers. Renewals are about 70% of revenue; the north-star metric is weekly active managers.";
    const reviewerFail = fake(() => JSON.stringify({ verdict: "fail", reason: "claims something" }));
    const r1 = await overviewSummary(fresh, fake(() => text), reviewerFail);
    expect(r1.source).toBe("rules");
    expect(r1.review).toMatch(/second model said claims something/);
    const fresh2 = memoryStore(freshMemory());
    const r2 = await overviewSummary(fresh2, fake(() => text), fake(() => JSON.stringify({ verdict: "pass" })));
    expect([r2.source, r2.review]).toEqual(["llm", "Checked by a second model"]);
  });
  it("Kabir passes the check (bank questions offline) → the activity is completed and verified; a wrong answer set doesn't", async () => {
    const view = await overviewView({ actorId: "emp_kabir" }, store);
    expect(view.canTake).toBe(true);
    expect(view.summary.source).toBe("rules");
    await expect(startOverviewCheck({ actorId: "emp_vikram" }, store, OFFLINE)).rejects.toThrow(/Only the joiner/);
    const a1 = await startOverviewCheck({ actorId: "emp_kabir" }, store, OFFLINE);
    expect(a1.source).toBe("bank");
    const stored = (await store.all<{ id: string; questions: { answer: number }[] }>("quiz_attempts")).find((a) => a.id === a1.attemptId)!;
    const wrong = await submitOverviewCheck({ actorId: "emp_kabir", attemptId: a1.attemptId, answers: stored.questions.map((q) => (q.answer + 1) % 4) }, store);
    expect(wrong.passed).toBe(false);
    expect((await store.get<Task>("tasks", "emp_kabir__functional_overview"))!.status).toBe("not_started");
    const a2 = await startOverviewCheck({ actorId: "emp_kabir" }, store, OFFLINE);
    const s2 = (await store.all<{ id: string; questions: { answer: number }[] }>("quiz_attempts")).find((a) => a.id === a2.attemptId)!;
    const right = await submitOverviewCheck({ actorId: "emp_kabir", attemptId: a2.attemptId, answers: s2.questions.map((q) => q.answer) }, store);
    expect(right.passed).toBe(true);
    expect(await store.get<Task>("tasks", "emp_kabir__functional_overview")).toMatchObject({ status: "completed", verified_by: "quiz" });
    expect((await overviewView({ actorId: "emp_kabir" }, store)).canTake).toBe(false);
  });
});

describe("the pre-joining pack consults the welcome-email decision", () => {
  it("records the chosen style (detailed: today's favourite) on the draft and as a choice; sent within 3 working days = +1", async () => {
    const ev = await ingestNewHire({ platform: "keka", raw: SAMPLE_EVENTS.keka }, store, { llm: OFFLINE, runAgents: false });
    const draftId = `drf_${ev.joiner_id}__welcome_email`;
    const draft = (await store.get<{ data: { strategy: { arm: string; line: string } }; content: string }>("ai_drafts", draftId))!;
    // Thompson sampling, seeded by the joiner's id (random per simulated hire): detailed is the favourite, so it is
    // picked most of the time but not always. What must hold every time: the draft follows the recorded choice.
    const { learningStats, historyCases } = await import("@/lib/learning");
    expect(learningStats(historyCases()).welcome_email.favourite).toBe("detailed");
    const arm = draft.data.strategy.arm;
    expect(["detailed", "short"]).toContain(arm);
    expect(draft.data.strategy.line).toMatch(new RegExp(`^Chose ${arm} welcome email: worked \\d+% across \\d+ past cases\\.$`));
    if (arm === "detailed") expect(draft.content).toMatch(/Your first week:/);
    else expect(draft.content).not.toMatch(/Your first week:/);
    const events = await store.all<{ kind: string; decision: string; nudge_id: string; arm: string; reward: number; rule: string }>("reward_events");
    const choices = events.filter((e) => e.kind === "choice" && e.decision === "welcome_email");
    expect(choices.map((e) => [e.nudge_id, e.arm])).toEqual([[`${draftId}#0`, arm]]);
    await approveDraft({ actorId: "emp_meera", draftId }, store);
    const rw = (await store.all<{ kind: string; nudge_id: string; reward: number; rule: string }>("reward_events")).find((e) => e.kind === "reward" && e.nudge_id === `${draftId}#0`)!;
    expect([rw.reward, rw.rule]).toEqual([1, "done_in_time"]);
  });
  it("a person regenerating it is a rejection (−1) of that style; when short leads, the short email is written", async () => {
    const ev = await ingestNewHire({ platform: "keka", raw: SAMPLE_EVENTS.keka }, store, { llm: OFFLINE, runAgents: false });
    const draftId = `drf_${ev.joiner_id}__welcome_email`;
    // Many live failures for "detailed" make "short" the favourite.
    const bad = Array.from({ length: 60 }, (_, i) => ({ id: `rw_x${i}_welcome_email`, kind: "reward", decision: "welcome_email", arm: "detailed", nudge_id: `x${i}`, joiner_id: ev.joiner_id, reward: -1, rule: "rejected", reason: "test", on_date: "2026-12-20", created_at: "2026-12-20T10:00:00Z" }));
    await store.insert("reward_events", bad);
    await generatePack({ actorId: "emp_meera", joinerId: ev.joiner_id!, kinds: ["welcome_email"], useLlm: false }, store, OFFLINE);
    const events = await store.all<{ kind: string; nudge_id: string; reward: number; rule: string; arm: string }>("reward_events");
    expect(events.find((e) => e.kind === "reward" && e.nudge_id === `${draftId}#0`)).toMatchObject({ reward: -1, rule: "rejected" });
    const next = events.find((e) => e.kind === "choice" && e.nudge_id === `${draftId}#1`)!;
    expect(next.arm).toBe("short");
    const draft = (await store.get<{ content: string; data: { strategy: { arm: string } } }>("ai_drafts", draftId))!;
    expect(draft.data.strategy.arm).toBe("short");
    expect(draft.content).not.toMatch(/Your first week/);
    expect(draft.content).toContain("Tara");
    expect(rulesWelcomeShort).toBeTypeOf("function");
  });
});

describe("the AI-did-this cards and the AI column", () => {
  it("HR counts briefs, skip-level briefs, cohort groupings, HRMS events and overview work at their listed minutes, in the tooltip too", () => {
    const base = { today: "2026-12-23", realToday: "2026-12-31", viewerId: "emp_meera", nudges: [], events: [], quizAttempts: [], anonQuestions: [], aiCalls: [], scenarios: [], runBands: {} };
    const w = summariseWork({
      ...base,
      extras: {
        briefs: [{ kind: "morning", on_date: "2026-12-23" }, { kind: "morning", on_date: "2026-12-22" }, { kind: "skip_level", on_date: "2026-12-23" }, { kind: "cohort_themes", on_date: "2026-12-21" }, { kind: "morning", on_date: "2026-11-01" }],
        hrms: [{ status: "done", created_at: "2026-12-31T10:00:00Z" }, { status: "failed", created_at: "2026-12-31T10:00:00Z" }],
        overview: [{ created_at: "2026-12-30T10:00:00Z" }],
      },
    });
    expect(w.extras).toEqual({ morning_brief: 2, skip_level_brief: 1, cohort_grouping: 1, hrms_event: 1, overview: 1 });
    expect(w.minutes).toBe(2 * EXTRA_MINUTES.morning_brief + EXTRA_MINUTES.skip_level_brief + EXTRA_MINUTES.cohort_grouping + EXTRA_MINUTES.hrms_event + EXTRA_MINUTES.overview);
    expect(extraAssumptions()).toHaveLength(5);
    expect(readFileSync("src/components/AiWorkCard.tsx", "utf8").match(/\.\.\.extraAssumptions\(\)/g)).toHaveLength(2);
  });
  it("live: a simulated hire, briefs and a skip-level prep show on HR's card; the skip-level manager's card counts theirs", async () => {
    // The records are stamped with the real clock, so read the work window at the real now (a fixed date fails once
    // the real date passes it).
    const at = new Date();
    await simulateNewHire({ actorId: "emp_meera" }, store, { llm: OFFLINE, runAgents: false });
    await myMorningBrief({ actorId: "emp_meera" }, store, OFFLINE);
    await skipLevelPoints({ actorId: "emp_kavya", joinerId: "emp_sneha" }, store, OFFLINE);
    const hr = await workSaved({ actorId: "emp_meera" }, store, at);
    expect([hr.extras.hrms_event, hr.extras.morning_brief, hr.extras.skip_level_brief]).toEqual([1, 1, 1]);
    const kavya = await managerWorkSaved({ actorId: "emp_kavya" }, store, at);
    expect(kavya.extras.skip_level_brief).toBe(1);
    const ananya = await managerWorkSaved({ actorId: "emp_ananya" }, store, at);
    expect(ananya.extras.skip_level_brief).toBe(0);
  });
  it("the AI column: Week-4 Cohort, Skip-Level and Functional Business Overview are live; 20 of 22", () => {
    for (const k of ["cohort_ceo", "skip_level", "functional_overview"] as const) expect(PLAN_AI[k].live, k).toBe(true);
    expect(liveAiKeys()).toHaveLength(20);
    expect(Object.entries(PLAN_AI).filter(([, v]) => !v.live).map(([k]) => k)).toEqual(["welcome_essentials", "workspace_setup"]);
  });
});

describe("the seed and the reset are unchanged", () => {
  it("the reset's run still makes the same 14 proposals, with no Prompt 6 LLM call", async () => {
    const calls: ChatMessage[][] = [];
    const spy = fake(() => "{}", calls);
    await store.resetDemo(demoSeed());
    const r = await runAgents({ trigger: "demo_reset", actorId: "system" }, store, spy);
    expect(r.created).toBe(14);
    const shape = (await store.all<Record<string, unknown>>("nudges"))
      .map((n) => ({ kind: n.kind, agent: n.agent, employee_id: n.employee_id, task_id: n.task_id, recipient_role: n.recipient_role, recipient_id: n.recipient_id, reason: n.reason, summary: n.summary, draft_text: n.draft_text, signals: n.signals, proposed_changes: n.proposed_changes }))
      .sort((a, b) => `${a.employee_id}${a.reason}${a.recipient_id}`.localeCompare(`${b.employee_id}${b.reason}${b.recipient_id}`));
    // The drafts come from the agents' own LLM path here (a fake reply that fails their checks → the rules text).
    expect(shape.map((s) => [s.kind, s.employee_id, s.reason, s.recipient_id])).toEqual((fixture as typeof shape).map((s) => [s.kind, s.employee_id, s.reason, s.recipient_id]));
    const prompts = calls.map((m) => String(m[0]?.content ?? ""));
    expect(prompts.some((p) => /polish the wording|CEO session|2-minute read|check a summary/.test(p))).toBe(false);
    expect(await store.all("ai_briefs")).toEqual([]);
    await setClock({ actorId: "emp_meera", today: "2026-12-23" }, store);
  });
});

describe("docs consistency: the agent count", () => {
  it("six agents (a Coordinator plus Risk, Journey, Follow-up, Analyst, Helpdesk) everywhere", async () => {
    const { AGENT_COPY, TEAM_SUB } = await import("@/lib/landingCopy");
    expect(Object.values(AGENT_COPY).map((a) => a.name)).toEqual(["Journey", "Risk", "Follow-up", "Analyst", "Helpdesk"]);
    expect(TEAM_SUB).toMatch(/^Six agents: rules decide, AI writes and explains/);
    expect(readFileSync("README.md", "utf8")).toContain("a team of six agents: rules decide, AI writes and explains (a Coordinator plus Risk, Journey, Follow-up, Analyst and Helpdesk)");
    expect(readFileSync("README.md", "utf8")).not.toMatch(/six AI agents/i);
    expect(readFileSync("docs/AI.md", "utf8")).toContain("**Six agents: rules decide, AI writes and explains** — a Coordinator plus five: Risk, Journey, Follow-up, Analyst and Helpdesk.");
    expect(readFileSync("docs/ARCHITECTURE.md", "utf8")).toContain("Six agents: rules decide, AI writes and explains — Coordinator + Journey, Follow-up, Risk, Analyst, Helpdesk");
    for (const f of ["README.md", "docs/AI.md", "docs/ARCHITECTURE.md"]) expect(readFileSync(f, "utf8"), f).not.toMatch(/Coordinator plus four|four agents/i);
  });
});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChatMessage, LlmProvider } from "@/lib/assistant/llm-types";
import { QUESTION_BANK } from "@/data/questionBank";
import { buildSeed } from "@/data/seed";
import { recommendFor, recWhyKey, RECOMMEND, validWhy, type AttemptForRec, type RecInput } from "@/lib/recommend";
import { getLlm } from "@/lib/server/llm";
import { recommendations, rulesRecommendations } from "@/lib/server/recommendations";
import { freshMemory, memoryStore, type Store } from "@/lib/server/store";
import { cacheGet } from "@/lib/server/ai";

function fake(reply: (items: { id: string; why: string }[]) => { id: string; text: string }[]) {
  const state = { calls: 0 };
  const provider: LlmProvider = {
    name: "fake",
    model: "fake-small",
    available: true,
    async chat(messages: ChatMessage[]) {
      state.calls++;
      const items = JSON.parse(messages[1].content!.split("<data>")[1].split("</data>")[0]) as { id: string; why: string }[];
      return { content: JSON.stringify({ items: reply(items) }), tool_calls: [], usage: { in: 50, out: 20 } };
    },
  };
  return { provider, state };
}

let store: Store;
const prevProvider = process.env.LLM_PROVIDER;
beforeEach(() => {
  store = memoryStore(freshMemory());
});
afterEach(() => {
  if (prevProvider === undefined) delete process.env.LLM_PROVIDER;
  else process.env.LLM_PROVIDER = prevProvider;
});

/** A pure input built from the seed, with the attempts replaced. */
function input(joinerId: string, attempts: AttemptForRec[] = [], patch: Partial<RecInput> = {}): RecInput {
  const s = buildSeed();
  return {
    joiner: s.employees.find((e) => e.id === joinerId)!,
    employees: s.employees,
    today: s.today,
    tasks: s.tasks,
    activities: s.activities,
    documents: s.documents,
    attempts,
    pulses: s.pulses,
    feedback: s.feedback,
    ...patch,
  };
}
const bank = Object.values(QUESTION_BANK).flat();
const q = (docId: string) => bank.find((x) => x.source.doc_id === docId)!;

describe("Recommended for you — rules from the data", () => {
  it("Sneha (no knowledge checks yet): low survey and pulses → support directory, POSH, buddy chat, with the scores in the reasons", async () => {
    const r = (await rulesRecommendations("emp_sneha", store)).emp_sneha;
    expect(r.map((x) => x.kind)).toEqual(["topic", "topic", "buddy"]);
    expect(r.map((x) => x.doc_id)).toEqual(["doc_support", "doc_posh", null]);
    expect(r[0].why).toBe("Your Day-30 survey (2/5) and your 7 Dec pulse (2/5) mention who to ask for help.");
    expect(r[1].why).toBe("Your Day-30 survey (2/5) mentions POSH training.");
    expect(r[2]).toMatchObject({ person_id: "emp_pooja", title: "Chat with Pooja (your buddy)" });
    expect(r[2].why).toBe('You said "Not really" to having someone to ask for help in 2 of your last 3 pulses, and your buddy lunch hasn\'t happened yet.');
    // The manager sees the same reasons about the joiner.
    expect(r[0].why_manager).toBe("Sneha's Day-30 survey (2/5) and their 7 Dec pulse (2/5) mention who to ask for help.");
    expect(r[2].why_manager).toMatch(/^Sneha said "Not really"/);
  });

  it("Priya (failed then retried Business Orientation): refreshers on the sections behind the missed questions", async () => {
    const r = (await rulesRecommendations("emp_priya", store)).emp_priya;
    expect(r[0]).toMatchObject({ kind: "refresher", doc_id: "doc_leave" });
    expect(r[0].why).toBe("You missed 2 questions on leave in the Business Orientation check (2 attempts).");
    expect(r[0].why_manager).toBe("Priya missed 2 questions on leave in the Business Orientation check (2 attempts).");
    const leaveQ = bank.find((x) => x.id === "doc_leave__b3")!;
    expect(r[0].sections).toContain(leaveQ.source.section);
    expect(r[1]).toMatchObject({ kind: "refresher", doc_id: "doc_conduct" });
    expect(r[1].why).toMatch(/^You missed 1 question on the code of conduct/);
  });

  it("a single passed check is not a reason for a refresher, even with a wrong answer", () => {
    const leave = q("doc_leave");
    const pii = q("doc_pii");
    const passedOnce: AttemptForRec = { task_id: "emp_sneha__business_orientation", employee_id: "emp_sneha", questions: [leave, pii, pii, pii, pii], answers: [leave.answer + 1, pii.answer, pii.answer, pii.answer, pii.answer], passed: true, on_date: "2026-12-20", submitted_at: "2026-12-20T10:00:00Z" };
    expect(recommendFor(input("emp_sneha", [passedOnce])).some((x) => x.kind === "refresher")).toBe(false);
    const failed = { ...passedOnce, answers: [leave.answer + 1, pii.answer + 1, pii.answer + 1, pii.answer, pii.answer], passed: false };
    const r = recommendFor(input("emp_sneha", [failed]));
    expect(r[0]).toMatchObject({ kind: "refresher", doc_id: "doc_pii", why: "You missed 2 questions on data handling in the Business Orientation check." });
    expect(r[1]).toMatchObject({ kind: "refresher", doc_id: "doc_leave" });
  });

  it("never more than 3, no duplicates, and an attempt dated after today is ignored", () => {
    const pii = q("doc_pii");
    const future: AttemptForRec = { task_id: "emp_sneha__posh_pii", employee_id: "emp_sneha", questions: [pii], answers: [pii.answer + 1], passed: false, on_date: "2026-12-30", submitted_at: "2026-12-30T10:00:00Z" };
    const r = recommendFor(input("emp_sneha", [future]));
    expect(r.length).toBeLessThanOrEqual(RECOMMEND.MAX_ITEMS);
    expect(new Set(r.map((x) => x.id)).size).toBe(r.length);
    expect(r.some((x) => x.kind === "refresher")).toBe(false);
  });

  it("no checks or low signals → the next learning item for the plan and journey day", () => {
    const s = buildSeed();
    const calm = recommendFor(input("emp_sneha", [], { pulses: s.pulses.map((p) => ({ ...p, score: 4, help: true, blocker: null })), feedback: s.feedback.filter((f) => f.kind !== "day30_survey") }));
    expect(calm.length).toBeGreaterThan(0);
    expect(calm.every((x) => x.kind === "next")).toBe(true);
    expect(calm[0].why).toMatch(/^(Next in the plan for Day \d+|Coming up on Day \d+|Next learning step in your HR plan)/);
  });

  it("scoping: joiner sees only their own, a manager only their joiners, HR everyone, a buddy nothing", async () => {
    expect(Object.keys(await rulesRecommendations("emp_sneha", store))).toEqual(["emp_sneha"]);
    expect(Object.keys(await rulesRecommendations("emp_ananya", store)).sort()).toEqual(["emp_rohan", "emp_sneha"]);
    expect(Object.keys(await rulesRecommendations("emp_meera", store)).sort()).toEqual(["emp_aarav", "emp_kabir", "emp_priya", "emp_rohan", "emp_sneha"]);
    expect(await rulesRecommendations("emp_pooja", store)).toEqual({});
    await expect(rulesRecommendations("emp_nobody", store)).rejects.toThrow(/Unknown person/);
  });
});

describe("Recommended for you — AI wording with a rules fallback", () => {
  it("without an LLM every reason is the rules text, with the reason the AI is offline", async () => {
    process.env.LLM_PROVIDER = "none";
    const r = await recommendations({ actorId: "emp_sneha" }, store, getLlm("attention", "small"));
    expect(r.reason).toBeTruthy();
    for (const x of r.byJoiner.emp_sneha) expect(x).toMatchObject({ source: "rules", why: x.why_rules });
  });

  it("uses a rewording that keeps the numbers, caches it, and rejects one that changes a number", async () => {
    const { provider, state } = fake((items) => items.map((i, n) => ({ id: i.id, text: n === 0 ? `Heads up: ${i.why.replace("2/5", "3/5")}` : `Worth a look — ${i.why}` })));
    const r = await recommendations({ actorId: "emp_sneha" }, store, provider);
    const [a, b] = r.byJoiner.emp_sneha;
    expect(a).toMatchObject({ source: "rules", why: a.why_rules });
    expect(b.source).toBe("llm");
    expect(b.why).toMatch(/^Worth a look — /);
    expect(r.reason).toMatch(/didn't pass/);
    expect(await cacheGet(recWhyKey("emp_sneha", b), "attention", store)).toEqual({ text: b.why });
    // A second read reuses the cache for the good line and asks again only for the rejected one.
    await recommendations({ actorId: "emp_sneha" }, store, provider);
    expect(state.calls).toBe(2);
  });

  it("a reply that copies the rules line is shown as the rules wording, without an offline badge, and isn't asked again", async () => {
    const { provider, state } = fake((items) => items.map((i) => ({ id: i.id, text: i.why })));
    const r = await recommendations({ actorId: "emp_sneha" }, store, provider);
    expect(r.reason).toBeNull();
    expect(r.byJoiner.emp_sneha.every((x) => x.source === "rules" && x.why === x.why_rules)).toBe(true);
    await recommendations({ actorId: "emp_sneha" }, store, provider);
    expect(state.calls).toBe(1);
  });

  it("a bad reply (not JSON) falls back to the rules text", async () => {
    const provider: LlmProvider = { name: "fake", model: "m", available: true, chat: async () => ({ content: "nope", tool_calls: [], usage: { in: 1, out: 1 } }) };
    const r = await recommendations({ actorId: "emp_sneha" }, store, provider);
    expect(r.byJoiner.emp_sneha.every((x) => x.source === "rules")).toBe(true);
    expect(r.reason).toBeTruthy();
  });

  it("managers get the rules reasons without an LLM call", async () => {
    const { provider, state } = fake((items) => items.map((i) => ({ id: i.id, text: `Reworded: ${i.why}` })));
    const r = await recommendations({ actorId: "emp_ananya" }, store, provider);
    expect(state.calls).toBe(0);
    expect(r.byJoiner.emp_sneha.every((x) => x.source === "rules")).toBe(true);
  });

  it("validWhy: same numbers, short, no gendered pronouns", () => {
    const rules = "You missed 2 questions on leave in the Business Orientation check (2 attempts).";
    expect(validWhy("Two attempts in, 2 questions on leave still tripped you up — 2 tries, worth a refresher.", rules)).toBe(true);
    expect(validWhy("You missed 3 questions on leave (2 attempts).", rules)).toBe(false);
    expect(validWhy("She missed 2 questions on leave (2 attempts).", rules)).toBe(false);
    expect(validWhy("x".repeat(200) + " 2 2", rules)).toBe(false);
  });
});

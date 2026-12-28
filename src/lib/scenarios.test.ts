// Scenario checks: the bank's rules, the attempt mix, rotation after a fail, server-side scoring of shuffled options,
// nothing secret in the browser payload, and HR-only review.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import type { ChatResult, LlmProvider } from "@/lib/assistant/llm-types";
import { buildSeed } from "@/data/seed";
import { seedScenarioBank } from "@/data/scenarioSeed";
import { attemptSet, CAST, pickSet, salvageScenarios, SCENARIO, scenarioChip, scenarioProblems, usableSets, validateScenarioReply, type ScenarioRow, type SetKey } from "@/lib/scenarios";
import { trackLlm } from "@/lib/server/ai";
import { flushAiAudit, withAudit } from "@/lib/server/audit";
import { openMaterial, startQuiz, submitQuiz } from "@/lib/server/quiz";
import { quizModules, reviewScenario, scenarioBankForHr, seedApproveDrafts, warmScenarioBank } from "@/lib/server/scenarios";
import { freshMemory, memoryStore, type Store } from "@/lib/server/store";
import type { DocumentRow, QuizQuestion } from "@/lib/types";
import { VERIFY } from "@/lib/verification";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "off", chat: () => Promise.reject(new Error("off")) };
const POSH = "emp_sneha__posh_pii";
const DOCS = buildSeed().documents;
const doc = (id: string) => DOCS.find((d) => d.id === id) as DocumentRow;

let mem: ReturnType<typeof freshMemory>;
let store: Store;
beforeEach(() => {
  mem = freshMemory();
  mem.scenario_bank = [];
  store = memoryStore(mem);
});

const good = (k: number, correctAt = k % 4) => ({
  situation: `Tara is in a team meeting on Monday and a colleague, Ishaan, asks her to share a customer list in the group chat. The list has personal data in it. (${k})`,
  question: "What should Tara do?",
  options: [0, 1, 2, 3].map((i) => ({ text: `Option ${i} for case ${k}`, correct: i === correctAt, why: `Because the document says so about option ${i}.` })),
});

/** A full, approved bank for some documents: 5 sets × 4, each with a known correct option. */
function bankFor(docIds: string[], status: ScenarioRow["status"] = "approved"): ScenarioRow[] {
  const rows: ScenarioRow[] = [];
  for (const d of docIds)
    for (let set = 1; set <= 5; set++)
      for (let n = 1; n <= 4; n++) {
        const g = good(n);
        rows.push({ id: `${d}__s${set}_${n}`, doc_id: d, set_no: set, situation: g.situation, question: `${d} set ${set} q${n}: what should Tara do?`, options: g.options.map((o) => ({ text: `${o.text} ${d}/${set}`, why: o.why })), answer: n % 4, status, review_source: status === "draft" ? null : "seed", reviewed_by: status === "draft" ? null : "emp_meera", reviewed_at: null, edited: false, edited_by: null, edited_at: null, model: "m", created_at: "2026-12-28T00:00:00Z" });
      }
  return rows;
}
const setBank = (rows: ScenarioRow[]) => (mem.scenario_bank = rows as unknown as typeof mem.scenario_bank);
const bankRows = () => mem.scenario_bank as unknown as ScenarioRow[];
const attemptRow = (id: string) => (mem.quiz_attempts as unknown as { id: string; questions: QuizQuestion[] }[]).find((a) => a.id === id)!;
const readAll = async () => {
  for (const docId of ["doc_posh", "doc_pii"]) await openMaterial({ actorId: "emp_sneha", docId, seconds: VERIFY.READ_MAX_S, reachedEnd: true }, store);
};
const wrongAll = (qs: QuizQuestion[]) => qs.map((q) => (q.answer + 1) % q.options.length);

describe("Scenario bank: every scenario is checked before it is stored", () => {
  const d = doc("doc_pii");
  const now = "2026-12-28T00:00:00Z";
  it("a well-formed reply: 2–3 sentence situation, 4 options, exactly one correct, a reason for every option", () => {
    const { valid, problems } = validateScenarioReply({ scenarios: [good(1), good(2), good(3), good(4)] }, d, 2, "m", now);
    expect(problems).toEqual([]);
    expect(valid).toHaveLength(4);
    expect(valid[0]).toMatchObject({ doc_id: "doc_pii", set_no: 2, status: "draft", answer: 1, review_source: null });
    expect(valid[0].options.every((o) => o.why.length >= 10)).toBe(true);
  });
  it("rejects: two correct options, a missing reason, 5 options, one sentence, PII, a web address, a real company, a name outside the cast", () => {
    const two = good(1);
    two.options[2].correct = true;
    const noWhy = good(2);
    noWhy.options[0].why = "";
    const five = { ...good(3), options: [...good(3).options, { text: "Extra", correct: false, why: "Not in the document at all." }] };
    const oneSentence = { ...good(4), situation: "Tara gets a request from Ishaan to share a full customer list in a big group chat today" };
    const email = { ...good(5), situation: good(5).situation + " Ishaan writes from ishaan@example.com to ask." };
    const phone = { ...good(6), question: "Tara calls +91 98765 43210 — what next?" };
    const url = { ...good(7), question: "Should Tara upload it to www.share-it.com?" };
    const real = { ...good(8), situation: "Tara works with Infosys on a project. Ishaan asks her for the customer list." };
    const name = { ...good(9), situation: "Tara is asked by Rajesh Kumar to share the list. The list has personal data." };
    const { valid, problems } = validateScenarioReply({ scenarios: [two, noWhy, five, oneSentence, email, phone, url, real, name].slice(0, 8) }, d, 1, "m", now);
    expect(valid).toHaveLength(0);
    const all = problems.join(" | ");
    expect(all).toMatch(/2 options marked correct/);
    expect(all).toMatch(/shape: options\.0\.why|shape: options/);
    expect(all).toMatch(/situation should be 2–3 sentences/);
    expect(all).toMatch(/email, phone or ID number/);
    expect(all).toMatch(/web address/);
    expect(all).toMatch(/real company \(Infosys\)/);
    expect(scenarioProblems({ ...name, options: name.options, answer: 0 }, d).join()).toMatch(/names outside the fictional cast: Rajesh, Kumar/);
    expect(scenarioProblems({ ...name, options: name.options, answer: 0 }, d, { names: false })).toEqual([]); // HR may edit in any name
  });
  it("only fictional people: the cast has no seed employee's name", () => {
    const people = buildSeed().employees.flatMap((e) => e.name.split(" "));
    for (const n of CAST) expect(people).not.toContain(n);
  });
});

describe("Attempts: 3 recall + 2 approved scenarios from one set", () => {
  it("an attempt mixes 3 document questions and 2 scenarios from ONE set; only approved scenarios are used", async () => {
    const rows = bankFor(["doc_posh", "doc_pii"]);
    for (const r of rows) if (r.set_no !== 3 || r.doc_id !== "doc_pii") r.status = r.set_no % 2 ? "draft" : "rejected"; // only doc_pii set 3 is approved
    setBank(rows);
    await readAll();
    const q = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
    const row = attemptRow(q.attemptId);
    expect(row.questions).toHaveLength(5);
    expect(row.questions.filter((x) => x.kind === "recall")).toHaveLength(3);
    const sc = row.questions.filter((x) => x.kind === "scenario");
    expect(sc).toHaveLength(2);
    expect(new Set(sc.map((x) => `${x.set!.doc_id}#${x.set!.set_no}`))).toEqual(new Set(["doc_pii#3"]));
    for (const s of sc) expect(bankRows().find((b) => b.id === s.id)!.status).toBe("approved");
  });

  it("fewer than 2 approved scenarios in every set → 5 recall questions, no error", async () => {
    const rows = bankFor(["doc_posh", "doc_pii"]);
    for (const r of rows) if (!r.id.endsWith("_1")) r.status = "draft"; // one approved per set
    setBank(rows);
    await readAll();
    const q = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
    expect(q.questions).toHaveLength(5);
    expect(attemptRow(q.attemptId).questions.every((x) => x.kind !== "scenario")).toBe(true);
    // An empty bank, too.
    setBank([]);
    const q2 = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
    expect(q2.questions).toHaveLength(5);
  });

  it("rotation on fail: the next attempt uses a different set — never the same set twice in a row while others exist", async () => {
    setBank(bankFor(["doc_posh", "doc_pii"]));
    await readAll();
    const used: string[] = [];
    for (let i = 0; i < 12; i++) {
      const q = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
      const row = attemptRow(q.attemptId);
      const s = attemptSet(row.questions)!;
      used.push(`${s.doc_id}#${s.set_no}`);
      const r = await submitQuiz({ actorId: "emp_sneha", attemptId: q.attemptId, answers: wrongAll(row.questions), acknowledged: true }, store);
      expect(r.passed).toBe(false);
    }
    for (let i = 1; i < used.length; i++) expect(used[i]).not.toBe(used[i - 1]);
    expect(new Set(used.slice(0, 10)).size).toBe(10); // it goes through all 10 sets (2 modules × 5) before repeating
  });

  it("an abandoned (unsubmitted) attempt doesn't move the rotation; a single usable set is reused", () => {
    const sets: SetKey[] = [{ doc_id: "a", set_no: 1 }];
    expect(pickSet(sets, { set: sets[0], passed: false }, "x")).toEqual(sets[0]);
    const five = [1, 2, 3, 4, 5].map((n) => ({ doc_id: "a", set_no: n }));
    expect(pickSet(five, { set: five[4], passed: false }, "x")).toEqual(five[0]);
    expect(pickSet(five, { set: five[2], passed: true }, "x")).toEqual(five[2]); // on pass nothing changes
    expect(pickSet([], null, "x")).toBeNull();
    expect(usableSets(bankFor(["a"], "draft"), ["a"])).toEqual([]);
  });

  it("shuffled options are scored on the server from the stored order: picking the bank's correct text passes", async () => {
    setBank(bankFor(["doc_posh", "doc_pii"]));
    await readAll();
    const q = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
    const row = attemptRow(q.attemptId);
    for (const s of row.questions.filter((x) => x.kind === "scenario")) {
      const b = bankRows().find((x) => x.id === s.id)!;
      expect(s.options).toEqual(s.order!.map((i) => b.options[i].text)); // the order shown is stored
      expect(s.options[s.answer]).toBe(b.options[b.answer].text);
      expect(s.whys).toEqual(s.order!.map((i) => b.options[i].why));
    }
    // The browser answers by position in what it was shown; the server maps it back.
    const shown = q.questions;
    const answers = shown.map((p) => {
      const s = row.questions.find((x) => x.id === p.id)!;
      if (s.kind !== "scenario") return s.answer;
      const b = bankRows().find((x) => x.id === s.id)!;
      return p.options.indexOf(b.options[b.answer].text);
    });
    const r = await submitQuiz({ actorId: "emp_sneha", attemptId: q.attemptId, answers, acknowledged: true }, store);
    expect(r).toMatchObject({ score: 5, total: 5, passed: true });
    const sr = r.results.find((x) => x.kind === "scenario")!;
    expect(sr.whys).toHaveLength(4); // after submit: the reason for every option
    expect(sr.situation).toBeTruthy();
  });

  it("no answers in the browser payload before submit (no answer index, reasons, explanation, order or set)", async () => {
    setBank(bankFor(["doc_posh", "doc_pii"]));
    await readAll();
    const q = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
    const json = JSON.stringify(q);
    for (const k of ['"answer"', '"whys"', '"why"', '"explanation"', '"order"', '"set"', '"set_no"', '"correct"', '"quote"', '"section"']) expect(json).not.toContain(k);
    for (const b of bankRows()) for (const o of b.options) expect(json).not.toContain(o.why);
    const sc = q.questions.filter((x) => "kind" in x && x.kind === "scenario");
    expect(sc).toHaveLength(2);
    expect(sc[0]).toMatchObject({ chip: scenarioChip("seed") });
  });

  it("the joiner's label is honest: a person's check vs the demo's seed approval", () => {
    expect(scenarioChip("person")).toBe("Scenario · written by AI, checked by HR");
    expect(scenarioChip("seed")).toBe("Scenario · written by AI, approved by HR at demo setup");
    expect(scenarioChip("seed")).not.toMatch(/live|now/i);
  });
});

describe("Scenario bank: warming (AI once, validated, retried, idempotent, audited)", () => {
  function fakeLlm(replies: (n: number) => unknown): LlmProvider & { calls: number } {
    const f = {
      name: "fake",
      model: "fake-model",
      available: true,
      calls: 0,
      async chat(): Promise<ChatResult> {
        f.calls++;
        return { content: JSON.stringify(replies(f.calls)), tool_calls: [], usage: { in: 10, out: 10 } };
      },
    };
    return f;
  }
  it("fills 5 sets × 4 for every module, retries invalid ones, stores drafts; re-running fills only gaps", async () => {
    // Every 3rd call returns an invalid set (two correct options): it is asked again.
    const llm = fakeLlm((n) => ({ scenarios: [1, 2, 3, 4].map((k) => (n % 3 === 0 ? { ...good(k), options: good(k).options.map((o) => ({ ...o, correct: true })) } : good(k))) }));
    const res = await warmScenarioBank(store, llm, { sleep: async () => {} });
    const modules = await quizModules(store);
    expect(res).toHaveLength(modules.length);
    expect(res.every((r) => r.missing === 0 && r.added === 20)).toBe(true);
    expect(bankRows()).toHaveLength(modules.length * SCENARIO.SETS_PER_MODULE * SCENARIO.PER_SET);
    expect(bankRows().every((s) => s.status === "draft" && !s.reviewed_by)).toBe(true);
    const calls = llm.calls;
    expect(calls).toBeGreaterThan(modules.length * 5); // the invalid replies were retried
    const again = await warmScenarioBank(store, llm, { sleep: async () => {} });
    expect(llm.calls).toBe(calls); // idempotent: nothing to fill
    expect(again.every((r) => r.added === 0)).toBe(true);
  });
  it("gives up on a set after 2 retries and leaves the gap (no error)", async () => {
    const llm = fakeLlm(() => ({ scenarios: [good(1)].map((g) => ({ ...g, options: g.options.map((o) => ({ ...o, correct: true })) })) }));
    const res = await warmScenarioBank(store, llm, { sleep: async () => {} });
    expect(res.every((r) => r.added === 0 && r.missing === 20)).toBe(true);
    expect(llm.calls).toBe(res.length * 5 * (1 + SCENARIO.MAX_RETRIES));
  });
  it("every generation call goes through the tracked provider and is audited as scenario_gen", async () => {
    const inner = fakeLlm(() => ({ scenarios: [1, 2, 3, 4].map((k) => good(k)) }));
    await warmScenarioBank(store, withAudit(trackLlm(inner, "quizzes", store), { feature: "scenario_gen" }), { sleep: async () => {} });
    await flushAiAudit();
    const rows = (mem.ai_calls as unknown as { feature: string; actor_role: string; prompt_version: string }[]).filter((r) => r.feature === "scenario_gen");
    expect(rows.length).toBe(inner.calls);
    expect(rows.every((r) => r.actor_role === "system" && r.prompt_version === "scenario_gen@1")).toBe(true);
  });
  it("demo setup: unreviewed drafts are approved as a SEED approval by Meera; db:reset re-applies it; the in-memory bank is seed-approved", async () => {
    setBank(bankFor(["doc_pii"], "draft"));
    const n = await seedApproveDrafts(store, "2026-12-28T10:00:00Z");
    expect(n).toBe(20);
    expect(bankRows().every((s) => s.status === "approved" && s.review_source === "seed" && s.reviewed_by === "emp_meera" && s.reviewed_at === "2026-12-28T10:00:00Z")).toBe(true);
    expect(readFileSync("supabase/seed.sql", "utf8")).toMatch(/update scenario_bank set status = 'approved', review_source = 'seed', reviewed_by = 'emp_meera', reviewed_at = now\(\);/);
    for (const r of seedScenarioBank("2026-12-28T00:00:00Z")) expect(r).toMatchObject({ status: "approved", review_source: "seed", reviewed_by: "emp_meera" });
    const schema = readFileSync("supabase/schema.sql", "utf8");
    expect(schema).toMatch(/create table if not exists scenario_bank/); // kept across db:reset
    expect(schema).toMatch(/array\['quiz_attempts', 'quiz_cache', 'scenario_bank'/); // RLS, no anon access (holds answers)
    expect(schema).toMatch(/'review_pack', 'scenario_gen'\)\);/);
  });
});

describe("Scenario bank: HR review (HR only)", () => {
  it("only HR can read or review the bank (API, page and proxy)", async () => {
    setBank(bankFor(["doc_pii"], "draft"));
    for (const who of ["emp_sneha", "emp_ananya", "emp_rahul", "nobody"]) {
      await expect(scenarioBankForHr(who, store)).rejects.toMatchObject({ status: 403 });
      await expect(reviewScenario({ actorId: who, id: "doc_pii__s1_1", action: "approve" }, store)).rejects.toMatchObject({ status: 403 });
    }
    expect(bankRows().every((s) => s.status === "draft")).toBe(true);
    const hr = await scenarioBankForHr("emp_meera", store);
    expect(hr.modules.find((m) => m.doc_id === "doc_pii")!.counts).toMatchObject({ approved: 0, draft: 20, rejected: 0 });
    const route = readFileSync("src/app/api/scenarios/route.ts", "utf8");
    expect(route).toContain("scenarioBankForHr(actorId)");
    expect(route).toContain("reviewScenario(b)");
    expect(readFileSync("src/proxy.ts", "utf8")).toContain('matcher: ["/hr/ai"]');
  });
  it("approve / reject are recorded as a person's decision; edit is checked by the same rules and marked 'Edited by a person'", async () => {
    setBank(bankFor(["doc_pii"], "draft"));
    await reviewScenario({ actorId: "emp_meera", id: "doc_pii__s1_1", action: "approve" }, store);
    await reviewScenario({ actorId: "emp_meera", id: "doc_pii__s1_2", action: "reject" }, store);
    const get = (id: string) => bankRows().find((s) => s.id === id)!;
    expect(get("doc_pii__s1_1")).toMatchObject({ status: "approved", review_source: "person", reviewed_by: "emp_meera" });
    expect(get("doc_pii__s1_2")).toMatchObject({ status: "rejected", review_source: "person" });
    const b = get("doc_pii__s1_3");
    const edit = { situation: "Tara finds a printout with salary details on the shared printer. Nobody is around to claim it.", question: "What should Tara do?", options: b.options, answer: 2 };
    await reviewScenario({ actorId: "emp_meera", id: b.id, action: "edit", edit }, store);
    expect(get(b.id)).toMatchObject({ edited: true, edited_by: "emp_meera", answer: 2, status: "draft", situation: edit.situation });
    await expect(reviewScenario({ actorId: "emp_meera", id: b.id, action: "edit", edit: { ...edit, situation: "Call Tara on 98765 43210. She has the list." } }, store)).rejects.toMatchObject({ status: 400 });
    const events = (mem.events as unknown as { action: string }[]).map((e) => e.action);
    expect(events).toEqual(expect.arrayContaining(["scenario.approved", "scenario.rejected", "scenario.edited"]));
  });
});

describe("Scenario bank: daily provider limits", () => {
  it("a long rate-limit wait (requests per day) stops the warm-up at once and leaves the gaps — no waiting, no error", async () => {
    let calls = 0;
    const llm: LlmProvider = { name: "fake", model: "m", available: true, chat: () => (calls++, Promise.reject(Object.assign(new Error("groq returned 429 (rate_limit_exceeded)"), { status: 429, retryAfter: 864 }))) };
    const slept: number[] = [];
    const res = await warmScenarioBank(store, llm, { sleep: async (ms) => void slept.push(ms) });
    expect(calls).toBe(1);
    expect(slept).toEqual([]);
    expect(res.reduce((n, r) => n + r.missing, 0)).toBe(res.length * 20);
  });
});

describe("Scenario bank: written by the smaller model, first sets first", () => {
  it("scenario:warm uses openai/gpt-oss-20b (never the live 120b); a SCENARIO_MODEL equal to the live model is refused", async () => {
    const { scenarioLlm } = await import("@/lib/server/scenarios");
    const env = { ...process.env };
    try {
      Object.assign(process.env, { LLM_PROVIDER: "groq", GROQ_API_KEY: "test-not-a-key", LLM_MODEL_SMALL: "openai/gpt-oss-120b" });
      delete process.env.SCENARIO_MODEL;
      delete process.env.LLM_MODEL;
      const llm = scenarioLlm();
      expect(llm.model).toBe("openai/gpt-oss-20b");
      process.env.SCENARIO_MODEL = "openai/gpt-oss-120b";
      expect(scenarioLlm().available).toBe(false);
    } finally {
      process.env = env;
    }
  });
  it("maxSets: fills sets 1–2 completely, leaves 3–5 alone; ai_calls records the 20b model", async () => {
    let calls = 0;
    const inner: LlmProvider = { name: "groq", model: "openai/gpt-oss-20b", available: true, chat: async () => (calls++, { content: JSON.stringify({ scenarios: [1, 2, 3, 4, 5, 6].map((k) => good(k)) }), tool_calls: [], usage: { in: 1, out: 1 } }) };
    const res = await warmScenarioBank(store, withAudit(trackLlm(inner, "quizzes", store), { feature: "scenario_gen" }), { maxSets: 2, sleep: async () => {} });
    await flushAiAudit();
    expect(res.every((r) => r.added === 8 && r.missing === 0)).toBe(true);
    expect(new Set(bankRows().map((s) => s.set_no))).toEqual(new Set([1, 2]));
    expect(bankRows().every((s) => s.model === "openai/gpt-oss-20b")).toBe(true);
    const audit = (mem.ai_calls as unknown as { feature: string; model: string }[]).filter((r) => r.feature === "scenario_gen");
    expect(audit).toHaveLength(calls);
    expect(audit.every((r) => r.model === "openai/gpt-oss-20b")).toBe(true);
  });
});

describe("Scenario bank: a partly broken reply", () => {
  it("keeps the scenario objects that parse on their own; each still goes through the full checks", () => {
    const ok1 = JSON.stringify(good(1));
    const ok2 = JSON.stringify(good(2));
    const broken = JSON.stringify(good(3)).replace("What should Tara do?", 'What should Tara do with the "main" branch?').replace('\\"main\\"', '"main"');
    const raw = `{"scenarios":[${ok1},${broken.replace(/\\"/g, '"')},${ok2}]}`;
    expect(() => JSON.parse(raw)).toThrow();
    const s = salvageScenarios(raw)!;
    expect(s.scenarios).toHaveLength(2);
    const { valid } = validateScenarioReply(s, doc("doc_pii"), 1, "m", "2026-12-29T00:00:00Z");
    expect(valid).toHaveLength(2);
    expect(salvageScenarios("not json at all")).toBeNull();
  });
});

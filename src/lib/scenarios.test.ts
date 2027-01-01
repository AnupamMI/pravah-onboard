// Scenario checks: the bank's rules, the attempt mix, rotation after a fail, server-side scoring of shuffled options,
// nothing secret in the browser payload, and HR-only review.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatResult, LlmProvider } from "@/lib/assistant/llm-types";
import { buildSeed } from "@/data/seed";
import { seedScenarioBank } from "@/data/scenarioSeed";
import { seedSql } from "@/data/seedSql";
import { attemptSet, byPriority, CAST, castNames, gaps, parseReview, pickPair, pickSet, piiRiskInCorrect, salvageScenarios, SCENARIO, scenarioChip, scenarioProblems, showable, usableSets, validateScenarioReply, type ScenarioRow, type SetKey } from "@/lib/scenarios";
import { trackLlm } from "@/lib/server/ai";
import { flushAiAudit, withAudit } from "@/lib/server/audit";
import { openMaterial, startQuiz, submitQuiz } from "@/lib/server/quiz";
import { quizModules, reviewScenario, reviewScenarioBank, scenarioBankForHr, seedApproveDrafts, warmScenarioBank } from "@/lib/server/scenarios";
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
        rows.push({ id: `${d}__s${set}_${n}`, doc_id: d, set_no: set, situation: g.situation, question: `${d} set ${set} q${n}: what should Tara do?`, options: g.options.map((o) => ({ text: `${o.text} ${d}/${set}`, why: o.why })), answer: n % 4, status, review_source: status === "draft" ? null : "seed", reviewed_by: status === "draft" ? null : "emp_meera", reviewed_at: null, edited: false, edited_by: null, edited_at: null, model: "m", created_at: "2026-12-28T00:00:00Z", ai_review: status === "approved" ? "pass" : null });
      }
  return rows;
}
const unreviewed = (rows: ScenarioRow[]) => rows.map((r) => ({ ...r, ai_review: null }));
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
  it("demo setup: drafts the AI reviewer passed are approved as a SEED approval by Meera; db:reset re-applies it; the in-memory bank is seed-approved", async () => {
    setBank(bankFor(["doc_pii"], "draft").map((r) => ({ ...r, ai_review: "pass" as const })));
    const n = await seedApproveDrafts(store, "2026-12-28T10:00:00Z");
    expect(n).toBe(20);
    expect(bankRows().every((s) => s.status === "approved" && s.review_source === "seed" && s.reviewed_by === "emp_meera" && s.reviewed_at === "2026-12-28T10:00:00Z")).toBe(true);
    expect(readFileSync("supabase/seed.sql", "utf8")).toMatch(/update scenario_bank set status = 'approved', review_source = 'seed', reviewed_by = 'emp_meera', reviewed_at = now\(\) where ai_review is distinct from 'fail' and review_source is distinct from 'person';/);
    for (const r of seedScenarioBank("2026-12-28T00:00:00Z").filter((x) => x.ai_review !== "fail")) expect(r).toMatchObject({ status: "approved", review_source: "seed", reviewed_by: "emp_meera" });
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
    expect(readFileSync("src/proxy.ts", "utf8")).toMatch(/const HR_ONLY = \/\^\\\/hr\\\/ai/);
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
  it("scenario:warm uses the setup model qwen/qwen3.8-27b (never a live model); a SETUP_MODEL equal to a live model is refused", async () => {
    const { scenarioLlm } = await import("@/lib/server/scenarios");
    const env = { ...process.env };
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-30T00:00:00Z")); // before the setup deadline (31 Dec 12:00 IST), after which setup is offline
    try {
      Object.assign(process.env, { LLM_PROVIDER: "groq", GROQ_API_KEY: "test-not-a-key" });
      for (const k of ["SETUP_MODEL", "LLM_MODEL", "LLM_MODEL_SMALL"]) delete process.env[k];
      expect(scenarioLlm().model).toBe("qwen/qwen3.8-27b");
      for (const live of ["openai/gpt-oss-120b", "openai/gpt-oss-20b"]) {
        process.env.SETUP_MODEL = live;
        expect(scenarioLlm().available).toBe(false);
      }
    } finally {
      process.env = env;
      vi.useRealTimers();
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

describe("Scenario bank: AI reviewer gate (failed → draft, never shown to joiners)", () => {
  const verdict = (o: Partial<Record<"logical" | "one_correct" | "safe" | "unique", boolean>>, reason = "Looks fine.") => JSON.stringify({ logical: true, one_correct: true, safe: true, unique: true, reason, ...o });
  const reviewer = (failIds: Set<string>, reasons: Record<string, string> = {}): LlmProvider => ({
    name: "groq",
    model: "openai/gpt-oss-20b",
    available: true,
    chat: async (messages): Promise<ChatResult> => {
      const text = String(messages[1].content);
      const hit = [...failIds].find((id) => text.includes(`${id.split("__")[0]} set ${id.split("_s")[1].split("_")[0]} q${id.split("_").at(-1)}:`));
      return { content: hit ? verdict({ logical: false }, reasons[hit] ?? "The client asks for their own email address.") : verdict({}), tool_calls: [], usage: { in: 50, out: 20 } };
    },
  });

  it("parseReview: pass only when all four checks hold; one line why", () => {
    expect(parseReview(JSON.parse(verdict({})))).toEqual({ verdict: "pass", reason: "Looks fine." });
    expect(parseReview(JSON.parse(verdict({ safe: false }, "Correct answer shares phone numbers with a vendor.")))).toEqual({ verdict: "fail", reason: "unsafe correct answer (PII / personal accounts): Correct answer shares phone numbers with a vendor." });
    expect(parseReview({ logical: "yes" })).toBeNull();
  });

  it("rules guard: a correct option that shares PII with a vendor or uses a personal account fails without a model call", () => {
    const s = (text: string) => ({ options: [{ text, why: "x" }, { text: "b", why: "x" }, { text: "c", why: "x" }, { text: "d", why: "x" }], answer: 0 });
    expect(piiRiskInCorrect(s("Share the joiners' phone numbers with the vendor only for the marketing campaign"))).toMatch(/^rules:/);
    expect(piiRiskInCorrect(s("Send the file from her personal email so it arrives faster"))).toMatch(/^rules:/);
    expect(piiRiskInCorrect(s("Decline to share the phone numbers with the vendor and tell the manager"))).toBeNull();
    expect(piiRiskInCorrect(s("Report it to the Internal Committee"))).toBeNull();
  });

  it("a failed scenario goes back to draft with the reason; it is never used in an attempt and never re-approved by the seed", async () => {
    setBank(unreviewed(bankFor(["doc_posh", "doc_pii"])));
    const bad = "doc_pii__s1_1";
    const res = await reviewScenarioBank(store, reviewer(new Set([bad])), { sleep: async () => undefined });
    expect(res.failed.map((f) => f.id)).toEqual([bad]);
    expect(res.reviewed).toBe(40);
    const row = bankRows().find((r) => r.id === bad)!;
    expect(row).toMatchObject({ status: "draft", review_source: null, reviewed_by: null, ai_review: "fail", ai_review_model: "openai/gpt-oss-20b" });
    expect(row.ai_review_reason).toBe("not logical: The client asks for their own email address.");
    expect(bankRows().filter((r) => r.id !== bad).every((r) => r.ai_review === "pass" && r.status === "approved")).toBe(true);
    expect(await seedApproveDrafts(store)).toBe(0); // failed drafts stay drafts
    // Even if a row somehow stays "approved" with a fail verdict, joiners never see it.
    expect(showable({ status: "approved", ai_review: "fail", review_source: "seed" })).toBe(false);
    // Attempts: 10 tries never include the failed scenario.
    await readAll();
    for (let i = 0; i < 10; i++) {
      const q = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
      expect(attemptRow(q.attemptId).questions.some((x) => x.id === bad)).toBe(false);
      await submitQuiz({ actorId: "emp_sneha", attemptId: q.attemptId, answers: wrongAll(attemptRow(q.attemptId).questions) }, store);
    }
    // Idempotent: a second pass reviews nothing new.
    expect((await reviewScenarioBank(store, reviewer(new Set()))).reviewed).toBe(0);
  });

  it("HR sees the reason; a gap opens so scenario:warm writes a replacement; a person's own approval is kept", async () => {
    const rows = unreviewed(bankFor(["doc_posh", "doc_pii"]));
    rows.find((r) => r.id === "doc_posh__s2_3")!.review_source = "person";
    setBank(rows);
    await reviewScenarioBank(store, reviewer(new Set(["doc_pii__s1_2", "doc_posh__s2_3"])), { sleep: async () => undefined });
    const hr = await scenarioBankForHr("emp_meera", store);
    const shown = hr.scenarios.find((s) => s.id === "doc_pii__s1_2")!;
    expect(shown.ai_review).toBe("fail");
    expect(shown.ai_review_reason).toMatch(/^not logical/);
    expect(gaps(bankRows(), "doc_pii", 2)).toEqual([{ set_no: 1, missing: 1 }]);
    const person = bankRows().find((r) => r.id === "doc_posh__s2_3")!;
    expect(person.status).toBe("approved"); // HR decided; the reason is still shown
    expect(person.ai_review).toBe("fail");
    expect(readFileSync("src/components/ScenarioBank.tsx", "utf8")).toContain("What to fix:");
  });

  it("the exported bank keeps failed rows as drafts (in-memory seed), like db:reset", () => {
    const rows = seedScenarioBank("2026-12-29T00:00:00Z");
    for (const r of rows) expect(r.status).toBe(r.ai_review === "fail" ? "draft" : "approved");
    expect(readFileSync("supabase/seed.sql", "utf8")).toMatch(/where ai_review is distinct from 'fail'/);
  });

  it("two scenarios in one attempt never share a fictional name when another pair exists", () => {
    const sc = (name: string, other: string) => ({ situation: `${name} asks ${other} for a file.`, question: `What should ${name} do?`, options: [{ text: "a", why: "" }] });
    const pair = pickPair([sc("Tara", "Omar"), sc("Tara", "Leela"), sc("Ishaan", "Maya")]);
    const names = pair.map((p) => castNames(`${p.situation} ${p.question}`));
    expect(names[0].some((n) => names[1].includes(n))).toBe(false);
    expect(castNames("Tara and Omar")).toEqual(["Tara", "Omar"]);
  });

  it("quiz intro is short: attempt, pass N of M, minutes, where questions come from", () => {
    const src = readFileSync("src/components/Verification.tsx", "utf8");
    expect(src).toContain("Questions come from your documents");
    expect(src).toContain('"; scenarios are from a bank HR reviews."');
  });
  it("scenario:warm reviews POSH, PII, the support directory and leave first, then the rest", async () => {
    expect(byPriority(["doc_conduct", "doc_leave", "doc_learn_cs", "doc_support", "doc_pii", "doc_posh"], (d) => d)).toEqual(["doc_posh", "doc_pii", "doc_support", "doc_leave", "doc_conduct", "doc_learn_cs"]);
    setBank(unreviewed(bankFor(["doc_leave", "doc_pii", "doc_posh"])));
    const seen: string[] = [];
    await reviewScenarioBank(store, reviewer(new Set()), { sleep: async () => undefined, log: (l) => seen.push(l.split("__")[0]) });
    expect([...new Set(seen)]).toEqual(["doc_posh", "doc_pii", "doc_leave"]);
  });
});

describe("Scenario reviewer: rules guard without the model", () => {
  it("with the provider offline, a correct answer that shares PII with a vendor still fails (and goes to draft); the rest stay unreviewed", async () => {
    const rows = unreviewed(bankFor(["doc_pii"]));
    rows[0].options[rows[0].answer] = { text: "Ask the vendor to use the company Drive and grant them named access to a folder with the phone list", why: "x" };
    setBank(rows);
    const off: LlmProvider = { name: "groq", model: "m", available: false, reason: "limit", chat: () => Promise.reject(new Error("off")) };
    const res = await reviewScenarioBank(store, off);
    expect(res.failed.map((f) => f.id)).toEqual([rows[0].id]);
    expect(res.pending).toBe(19);
    expect(bankRows().find((r) => r.id === rows[0].id)).toMatchObject({ status: "draft", ai_review: "fail", ai_review_model: "rules" });
  });
});

describe("Scenario gate: only reviewed + passed scenarios are served", () => {
  it("approved but not yet reviewed → never in an attempt; fewer than 2 passed in every set → all recall questions", async () => {
    setBank(unreviewed(bankFor(["doc_posh", "doc_pii"])));
    await readAll();
    const q = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
    expect(attemptRow(q.attemptId).questions.every((x) => x.kind === "recall")).toBe(true);
    expect(attemptRow(q.attemptId).questions).toHaveLength(5);
    // One passed per set isn't enough either.
    setBank(bankFor(["doc_posh", "doc_pii"]).map((r) => ({ ...r, ai_review: r.id.endsWith("_1") ? ("pass" as const) : null })));
    expect(usableSets(bankRows(), ["doc_posh", "doc_pii"])).toEqual([]);
    expect(showable({ status: "approved", ai_review: null, review_source: "seed" })).toBe(false);
    expect(showable({ status: "approved", ai_review: "pass", review_source: "seed" })).toBe(true);
  });
  it("HR may approve a failed scenario after reading the reason: shown as checked by HR, logged with who and when, kept by the seed and by a reset", async () => {
    const rows = bankFor(["doc_pii"], "draft");
    rows[0].ai_review = "fail";
    rows[0].ai_review_reason = "another option defensible";
    setBank(rows);
    expect(showable(bankRows()[0])).toBe(false);
    const res = await reviewScenario({ actorId: "emp_meera", id: rows[0].id, action: "approve" }, store);
    const row = bankRows().find((r) => r.id === rows[0].id)!;
    expect(row).toMatchObject({ status: "approved", review_source: "person", reviewed_by: "emp_meera", ai_review: "fail", ai_review_reason: "another option defensible" });
    expect(Date.parse(row.reviewed_at!)).toBeGreaterThan(Date.now() - 60_000);
    expect(res.ok).toBe(true);
    expect(showable(row)).toBe(true);
    expect(scenarioChip(row.review_source ?? undefined)).toBe("Scenario · written by AI, checked by HR");
    // Logged: who and when, and that it was approved over a failed AI review.
    const ev = (await store.all<{ action: string; actor: string; entity_id: string; after: Record<string, unknown> }>("events")).filter((e) => e.action === "scenario.approved" && e.entity_id === row.id);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ actor: "emp_meera", after: { checked_by: "emp_meera", checked_by_name: "Meera Joshi", review_source: "person", ai_review: "fail", ai_review_reason: "another option defensible" } });
    expect(ev[0].after.checked_at).toBe(row.reviewed_at);
    // Its slot stays filled (no replacement written), the seed approval leaves it alone, and so does db:reset.
    expect(gaps(bankRows(), "doc_pii", 1).find((g) => g.set_no === 1)?.missing ?? 0).toBe(0);
    expect(await seedApproveDrafts(store)).toBe(0);
    expect(seedSql()).toMatch(/where ai_review = 'fail' and review_source is distinct from 'person'/);
    expect(seedSql()).toMatch(/where ai_review is distinct from 'fail' and review_source is distinct from 'person'/);
  });
});

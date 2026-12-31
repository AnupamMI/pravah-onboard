import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { QUESTION_BANK } from "@/data/questionBank";
import { buildSeed, DEMO_TODAY, EXPECTED_PROGRESS } from "@/data/seed";
import { extractThemes, insightItems } from "@/lib/agents/insight";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { describeEvent } from "@/lib/client/data";
import { computeHealth, evidencedProgress } from "@/lib/health";
import { groundedIn, validateGenerated } from "@/lib/quiz";
import { isOverdue, progress } from "@/lib/rules";
import { updateTaskStatus } from "@/lib/server/actions";
import { addReflection, openMaterial, startQuiz, submitQuiz, warmQuizCache } from "@/lib/server/quiz";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "@/lib/server/store";
import type { DocumentRow, QuizQuestion, Snapshot } from "@/lib/types";
import { materialDocs, quizPassed, VERIFY } from "@/lib/verification";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "off", chat: () => Promise.reject(new Error("off")) };
let mem: ReturnType<typeof freshMemory>;
let store: Store;
beforeEach(() => {
  mem = freshMemory();
  store = memoryStore(mem);
});

type Row = { id: string; questions: QuizQuestion[] };
const attemptRow = (id: string) => (mem.quiz_attempts as unknown as Row[]).find((a) => a.id === id)!;
const task = async (id: string) => (await loadSnapshot(store)).tasks.find((t) => t.id === id)!;
const POSH = "emp_sneha__posh_pii";
/** Open both documents, read each to the end for the minimum reading time (the reading gate). */
const openPosh = async () => {
  for (const docId of ["doc_posh", "doc_pii"]) {
    await openMaterial({ actorId: "emp_sneha", docId }, store);
    await openMaterial({ actorId: "emp_sneha", docId, seconds: VERIFY.READ_MAX_S, reachedEnd: true }, store);
  }
};
/** Answer `right` questions correctly and the rest wrongly. */
const answers = (qs: QuizQuestion[], right: number) => qs.map((q, i) => (i < right ? q.answer : (q.answer + 1) % 4));
const health = (snap: Snapshot) => {
  const sneha = snap.employees.find((e) => e.id === "emp_sneha")!;
  return computeHealth(sneha, snap.tasks.filter((t) => t.employee_id === "emp_sneha"), snap.feedback, snap.today, snap.quiz_attempts);
};

describe("seed: evidence rules and the brief's progress table", () => {
  const seed = buildSeed();
  it("computed progress still matches the brief (75 / 45 / 90 / 35 / 60) at the demo date", () => {
    for (const [id, pct] of Object.entries(EXPECTED_PROGRESS)) expect(progress(seed.tasks.filter((t) => t.employee_id === id)), id).toBe(pct);
  });
  it("every seeded completion is verified by the seed; nothing is awaiting verification", () => {
    const done = seed.tasks.filter((t) => t.status === "completed");
    expect(done.length).toBeGreaterThan(50);
    expect(done.every((t) => t.verified_by === "seed")).toBe(true);
    expect(seed.tasks.some((t) => t.status === "awaiting_verification")).toBe(false);
  });
  it("verify rule per activity: learning → quiz, compliance → quiz_ack, meetings → confirm, KRA → joiner_confirm, joining documents → hr_verify", () => {
    const v = (key: string, tpl = "tpl_hr") => seed.activities.find((a) => a.id === `${tpl}__${key}`)!.verify;
    expect([v("posh_pii"), v("hr_data_signoff"), v("hr_labour_law"), v("business_orientation")]).toEqual(["quiz_ack", "quiz_ack", "quiz_ack", "quiz_ack"]);
    expect([v("support_directory"), v("job_training"), v("hr_tools")]).toEqual(["quiz", "quiz", "quiz"]);
    expect([v("buddy_lunch"), v("skip_level"), v("mgr_buddy_calls")]).toEqual(["confirm", "confirm", "confirm"]);
    expect(v("kra")).toBe("joiner_confirm"); // the manager marks it done, the joiner confirms (AceVector's plan)
    expect(v("joining_docs")).toBe("hr_verify");
    expect(v("job_training", "tpl_default")).toBe("none"); // no learning document linked in the default plan
  });
  it("every knowledge-check activity links at least one approved document with a question bank", () => {
    const docs = new Set(seed.documents.filter((d) => d.approved).map((d) => d.id));
    for (const a of seed.activities.filter((x) => x.verify === "quiz" || x.verify === "quiz_ack")) {
      const linked = materialDocs({ activity_id: a.id }, seed.activities, docs);
      expect(linked.length, a.id).toBeGreaterThan(0);
      expect(linked.flatMap((d) => QUESTION_BANK[d] ?? []).length, a.id).toBeGreaterThanOrEqual(VERIFY.QUIZ_ACK_QUESTIONS);
    }
  });
});

describe("knowledge checks can't be ticked off", () => {
  it("the joiner can't complete a quiz task directly, or start the check before opening every linked document", async () => {
    await expect(updateTaskStatus({ actorId: "emp_sneha", taskId: POSH, status: "completed" }, store)).rejects.toMatchObject({ status: 409 });
    await expect(updateTaskStatus({ actorId: "emp_sneha", taskId: POSH, status: "in_progress" }, store)).rejects.toMatchObject({ status: 409 });
    await expect(startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE)).rejects.toMatchObject({ status: 409 });

    await openMaterial({ actorId: "emp_sneha", docId: "doc_posh" }, store);
    expect(await task(POSH)).toMatchObject({ status: "in_progress", opened_docs: ["doc_posh"] }); // moved on its own
    await expect(startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE)).rejects.toThrow(/PII & data handling/);
    await expect(updateTaskStatus({ actorId: "emp_sneha", taskId: POSH, status: "completed" }, store)).rejects.toMatchObject({ status: 409 });

    await openMaterial({ actorId: "emp_sneha", docId: "doc_pii", seconds: 95 }, store);
    expect((await task(POSH)).time_spent_s).toBe(95);
    await openMaterial({ actorId: "emp_sneha", docId: "doc_posh", seconds: 60, reachedEnd: true }, store);
    await openMaterial({ actorId: "emp_sneha", docId: "doc_pii", reachedEnd: true }, store);
    const q = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
    expect(q.questions).toHaveLength(VERIFY.QUIZ_ACK_QUESTIONS);
    expect(JSON.stringify(q.questions)).not.toMatch(/"answer"|explanation/); // the browser never gets the answers
  });

  it("only the joiner takes their check; another person can't start or submit it", async () => {
    await openPosh();
    await expect(startQuiz({ actorId: "emp_ananya", taskId: POSH }, store, OFFLINE)).rejects.toMatchObject({ status: 403 });
    const q = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
    await expect(submitQuiz({ actorId: "emp_aarav", attemptId: q.attemptId, answers: [0, 0, 0, 0, 0] }, store)).rejects.toMatchObject({ status: 403 });
  });
});

describe("pass marks", () => {
  it("quiz: 70 %; quiz_ack: 80 % and the acknowledgement", () => {
    expect(quizPassed(7, 10, "quiz")).toBe(true);
    expect(quizPassed(6, 10, "quiz")).toBe(false);
    expect(quizPassed(3, 4, "quiz")).toBe(true);
    expect(quizPassed(2, 4, "quiz")).toBe(false);
    expect(quizPassed(4, 5, "quiz_ack", true)).toBe(true);
    expect(quizPassed(4, 5, "quiz_ack", false)).toBe(false);
    expect(quizPassed(3, 5, "quiz_ack", true)).toBe(false);
    expect(quizPassed(5, 5, "quiz_ack", false)).toBe(false);
  });

  it("Sneha fails once (explanations shown), retries with fresh questions, passes → Verified, logged, health rises", async () => {
    const before = health(await loadSnapshot(store)).score;
    await openPosh();
    const a1 = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
    const r1 = await submitQuiz({ actorId: "emp_sneha", attemptId: a1.attemptId, answers: answers(attemptRow(a1.attemptId).questions, 3), acknowledged: true }, store);
    expect(r1).toMatchObject({ score: 3, total: 5, passed: false });
    expect(r1.results.every((r) => r.explanation.length > 10 && r.source.title)).toBe(true);
    expect((await task(POSH)).status).toBe("in_progress");
    await expect(submitQuiz({ actorId: "emp_sneha", attemptId: a1.attemptId, answers: [0, 0, 0, 0, 0] }, store)).rejects.toMatchObject({ status: 409 });

    const a2 = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
    const ids1 = new Set(attemptRow(a1.attemptId).questions.map((q) => q.id));
    expect(attemptRow(a2.attemptId).questions.some((q) => ids1.has(q.id))).toBe(false); // fresh questions
    const noAck = await submitQuiz({ actorId: "emp_sneha", attemptId: a2.attemptId, answers: answers(attemptRow(a2.attemptId).questions, 4), acknowledged: false }, store);
    expect(noAck).toMatchObject({ passed: false, missingAck: true });

    const a3 = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
    const r3 = await submitQuiz({ actorId: "emp_sneha", attemptId: a3.attemptId, answers: answers(attemptRow(a3.attemptId).questions, 4), acknowledged: true }, store);
    expect(r3).toMatchObject({ score: 4, total: 5, passed: true });

    const snap = await loadSnapshot(store);
    expect(snap.tasks.find((t) => t.id === POSH)).toMatchObject({ status: "completed", verified_by: "quiz" });
    expect(snap.quiz_attempts.map((a) => [a.score, a.passed])).toEqual(expect.arrayContaining([[3, false], [4, false], [4, true]]));
    const ev = snap.events.find((e) => e.action === "quiz.attempted" && (e.after as { passed: boolean }).passed)!;
    expect(describeEvent(ev, snap)).toBe("Sneha Iyer passed the POSH & PII knowledge check (4/5) — Verified");
    expect(snap.events.filter((e) => e.action === "quiz.attempted")).toHaveLength(3);
    expect(health(snap).score).toBeGreaterThan(before);
  });

  it("a pass under 30 s is a flag for managers / HR, never points", async () => {
    await openPosh();
    const a = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
    const r = await submitQuiz({ actorId: "emp_sneha", attemptId: a.attemptId, answers: answers(attemptRow(a.attemptId).questions, 5), acknowledged: true }, store);
    expect(r.fast).toBe(true);
    const h = health(await loadSnapshot(store));
    expect(h.flags.map((f) => f.label)).toContain(`Quiz passed unusually fast (<${VERIFY.FAST_PASS_SECONDS} s)`);
    expect(100 + h.signals.reduce((s, x) => s + x.points, 0)).toBe(h.score); // flags don't touch the score
  });
});

describe("confirm and hr_verify need the counterpart", () => {
  const LUNCH = "emp_sneha__buddy_lunch";
  it("joiner marks the buddy lunch done → awaiting Pooja; only Pooja's confirmation makes it Verified", async () => {
    await updateTaskStatus({ actorId: "emp_sneha", taskId: LUNCH, status: "completed" }, store);
    let t = await task(LUNCH);
    expect(t.status).toBe("awaiting_verification");
    expect(isOverdue(t, DEMO_TODAY)).toBe(false); // the joiner did her part
    // Asking again doesn't complete it.
    await updateTaskStatus({ actorId: "emp_sneha", taskId: LUNCH, status: "completed" }, store);
    expect((await task(LUNCH)).status).toBe("awaiting_verification");
    // Pooja sends it back…
    await updateTaskStatus({ actorId: "emp_pooja", taskId: LUNCH, status: "in_progress" }, store);
    expect((await loadSnapshot(store)).events[0].action).toBe("task.verification_rejected");
    // …Sneha asks again, Pooja confirms.
    await updateTaskStatus({ actorId: "emp_sneha", taskId: LUNCH, status: "completed" }, store);
    await updateTaskStatus({ actorId: "emp_pooja", taskId: LUNCH, status: "completed" }, store);
    t = await task(LUNCH);
    expect(t).toMatchObject({ status: "completed", verified_by: "emp_pooja" });
    const snap = await loadSnapshot(store);
    expect(describeEvent(snap.events[0], snap)).toBe("Pooja Bansal confirmed “Meet Your Buddy & Team Lunch” for Sneha Iyer — Verified");
  });

  it("the manager isn't the buddy-lunch counterpart: her click completes it as self-reported", async () => {
    await updateTaskStatus({ actorId: "emp_sneha", taskId: LUNCH, status: "completed" }, store);
    await updateTaskStatus({ actorId: "emp_ananya", taskId: LUNCH, status: "completed" }, store);
    expect(await task(LUNCH)).toMatchObject({ status: "completed", verified_by: null });
  });

  it("the KRA: the manager marks it done, the joiner confirms; joining documents are approved by HR", async () => {
    // The joiner can't complete it first: the manager marks it done after the goals conversation.
    await expect(updateTaskStatus({ actorId: "emp_sneha", taskId: "emp_sneha__kra", status: "completed" }, store)).rejects.toThrow(/Your manager marks this done/);
    await updateTaskStatus({ actorId: "emp_ananya", taskId: "emp_sneha__kra", status: "completed" }, store);
    expect(await task("emp_sneha__kra")).toMatchObject({ status: "awaiting_verification", verified_by: null });
    await updateTaskStatus({ actorId: "emp_sneha", taskId: "emp_sneha__kra", status: "completed" }, store);
    expect(await task("emp_sneha__kra")).toMatchObject({ status: "completed", verified_by: "emp_sneha" });

    mem.tasks = mem.tasks.map((t) => (t.id === "emp_kabir__joining_docs" ? { ...t, status: "not_started", completed_at: null, verified_by: null } : t));
    await updateTaskStatus({ actorId: "emp_kabir", taskId: "emp_kabir__joining_docs", status: "completed" }, store);
    expect((await task("emp_kabir__joining_docs")).status).toBe("awaiting_verification");
    await updateTaskStatus({ actorId: "emp_meera", taskId: "emp_kabir__joining_docs", status: "completed" }, store);
    expect(await task("emp_kabir__joining_docs")).toMatchObject({ status: "completed", verified_by: "emp_meera" });
  });

  it("awaiting verification counts half in progress, like in progress", async () => {
    const before = progress((await loadSnapshot(store)).tasks.filter((t) => t.employee_id === "emp_sneha"));
    await updateTaskStatus({ actorId: "emp_sneha", taskId: LUNCH, status: "completed" }, store);
    const after = progress((await loadSnapshot(store)).tasks.filter((t) => t.employee_id === "emp_sneha"));
    expect(after).toBe(before + 2); // +½ of 26 tasks ≈ 1.9 points
  });
});

describe("trust signals in the health score", () => {
  it("a manager marking POSH done is self-reported: it counts half in the schedule check and is flagged", async () => {
    await updateTaskStatus({ actorId: "emp_ananya", taskId: POSH, status: "completed" }, store);
    const snap = await loadSnapshot(store);
    const tasks = snap.tasks.filter((t) => t.employee_id === "emp_sneha");
    expect(tasks.find((t) => t.id === POSH)!.verified_by).toBeNull();
    expect(evidencedProgress(tasks)).toBeLessThan(progress(tasks));
    const h = health(snap);
    expect(h.signals.find((s) => s.key === "behind")!.detail).toMatch(/1 self-reported mandatory item counts half/);
    expect(h.flags.some((f) => f.key === "self_reported")).toBe(true);
  });
});

describe("quiz questions only reference the source documents", () => {
  const seed = buildSeed();
  const doc = (id: string) => seed.documents.find((d) => d.id === id)!;

  it("every pre-written question is grounded in its own document (section + quote word for word)", () => {
    for (const [docId, qs] of Object.entries(QUESTION_BANK)) {
      expect(seed.documents.some((d) => d.id === docId), docId).toBe(true);
      for (const q of qs) expect(groundedIn(q, [doc(docId)]), q.id).toBe(true);
    }
  });

  it("LLM questions that cite another document, invent a quote or use outside knowledge are dropped", () => {
    const good = { q: "By when must the POSH training be completed?", options: ["Day 7", "Day 30", "Day 60", "Day 90"], answer: 0, explanation: "Training is mandatory: by Day 7.", source: { doc_id: "doc_posh", section: "Training is mandatory", quote: "must be completed within your first week" } };
    const reply = {
      questions: [
        good,
        { ...good, q: "How many weeks of maternity leave do employees get?", source: { doc_id: "doc_posh", section: "Training is mandatory", quote: "26 weeks of paid maternity leave" } },
        { ...good, source: { doc_id: "doc_leave", section: "Earned leave", quote: "18 days a year" } },
        { ...good, source: { doc_id: "doc_posh", section: "Whistleblowing", quote: "must be completed within your first week" } },
        { ...good, options: ["Day 7", "Day 7", "Day 60", "Day 90"] },
        { q: "broken" },
      ],
    };
    const kept = validateGenerated(reply, doc("doc_posh"));
    expect(kept).toHaveLength(1);
    expect(kept[0].source.doc_id).toBe("doc_posh");
  });

  it("with an LLM, served questions come only from the linked documents and the pool is cached per document version", async () => {
    let calls = 0;
    const fake: LlmProvider = {
      name: "fake",
      model: "fake-1",
      available: true,
      chat: async (messages) => {
        calls++;
        const id = /<document id="([^"]+)"/.exec(String(messages[1].content))![1];
        const own = QUESTION_BANK[id].map((q) => ({ ...q, answer: 0 }));
        const foreign = { ...QUESTION_BANK.doc_leave[0], source: { ...QUESTION_BANK.doc_leave[0].source, doc_id: id } };
        return { content: JSON.stringify({ questions: [...own, foreign] }), tool_calls: [] };
      },
    };
    await openPosh();
    // Only reviewed + passed scenarios are served: mark the seed bank as passed for this test.
    for (const r of mem.scenario_bank) r.ai_review = "pass";
    const q = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, fake);
    expect(q.source).toBe("llm");
    const all = attemptRow(q.attemptId).questions;
    expect(all.filter((x) => x.kind === "scenario")).toHaveLength(2); // + 2 from the HR-approved scenario bank (scenarios.test.ts)
    const served = all.filter((x) => x.kind !== "scenario");
    expect(all.every((x) => ["doc_posh", "doc_pii"].includes(x.source.doc_id))).toBe(true);
    expect(served.every((x) => groundedIn(x, [doc("doc_posh"), doc("doc_pii")]))).toBe(true);
    expect(new Set(served.map((x) => x.source.doc_id)).size).toBe(2); // both documents covered
    expect(calls).toBe(2);
    await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, fake);
    expect(calls).toBe(2); // cached per document version
    expect((mem.quiz_cache as { id: string }[]).map((c) => c.id).sort()).toEqual(["doc_pii@v1", "doc_posh@v1"]);
  });

  it("an LLM reply that doesn't validate falls back to the pre-written bank", async () => {
    const junk: LlmProvider = { name: "fake", model: "x", available: true, chat: async () => ({ content: '{"questions":[{"q":"?"}]}', tool_calls: [] }) };
    await openPosh();
    const q = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, junk);
    expect(q.source).toBe("bank");
    expect(attemptRow(q.attemptId).questions.filter((x) => x.kind !== "scenario").every((x) => x.id.includes("__b"))).toBe(true);
  });

  it("a citation of a whole list item (no bold label) is kept, shown as a short label, and still grounded", () => {
    const longSection = "Never paste customer or employee PII into personal tools, public AI tools or chat outside approved channels.";
    const q = { q: "Where may you paste employee PII?", options: ["Nowhere outside approved channels", "Public AI tools", "Personal notes apps", "Any chat"], answer: 0, explanation: "The PII page forbids it.", source: { doc_id: "doc_pii", section: longSection, quote: "public AI tools or chat outside approved channels" } };
    const [kept] = validateGenerated({ questions: [q] }, doc("doc_pii"));
    expect(kept.source.section).toBe("Never paste customer or employee PII…");
    expect(groundedIn(kept, [doc("doc_pii")])).toBe(true);
  });

  it("an unapproved document isn't used", () => {
    const d: DocumentRow = { ...doc("doc_posh"), approved: false };
    expect(groundedIn(QUESTION_BANK.doc_posh[0], [d])).toBe(false);
  });
});

describe("reflections feed the Insight agent", () => {
  it("an optional reflection after a check becomes Insight evidence, never a gate", async () => {
    await openPosh();
    const a = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
    await submitQuiz({ actorId: "emp_sneha", attemptId: a.attemptId, answers: answers(attemptRow(a.attemptId).questions, 5), acknowledged: true }, store);
    await addReflection({ actorId: "emp_sneha", attemptId: a.attemptId, text: "Nobody told me when the POSH deadline was — a Day-1 checklist would help." }, store);
    const snap = await loadSnapshot(store);
    expect(insightItems(snap).some((i) => i.kind === "reflection")).toBe(true);
    const theme = extractThemes(snap, snap.employees.filter((e) => e.role === "joiner")).find((t) => t.id === "compliance_timing")!;
    expect(theme.evidence.some((e) => e.source === "Knowledge-check reflection")).toBe(true);
    await expect(addReflection({ actorId: "emp_aarav", attemptId: a.attemptId, text: "x" }, store)).rejects.toMatchObject({ status: 403 });
  });
});

describe("quiz:warm — cache AI questions for every quiz-type document", () => {
  const bankReply = (id: string) => JSON.stringify({ questions: QUESTION_BANK[id].map((q) => ({ ...q, answer: 0 })) });
  const docOf = (messages: { content: unknown }[]) => /<document id="([^"]+)"/.exec(String(messages[1].content))![1];

  it("one document at a time, retrying with backoff on 429, then skipping what's cached", async () => {
    const seen: string[] = [];
    const waits: number[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    let limited = 2; // the first two calls are rate-limited
    const fake: LlmProvider = {
      name: "fake",
      model: "fake-1",
      available: true,
      chat: async (messages) => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await Promise.resolve();
        inFlight--;
        if (limited-- > 0) throw Object.assign(new Error("fake returned 429 (rate_limit_exceeded)"), { status: 429 });
        const id = docOf(messages);
        seen.push(id);
        return { content: bankReply(id), tool_calls: [] };
      },
    };
    const results = await warmQuizCache(store, fake, { baseDelayMs: 1000, sleep: async (ms) => void waits.push(ms) });
    const quizDocs = ["doc_conduct", "doc_labour", "doc_learn_cs", "doc_learn_hr", "doc_learn_product", "doc_learn_tech", "doc_leave", "doc_pii", "doc_posh", "doc_support"];
    expect(results.map((r) => r.doc_id)).toEqual(quizDocs);
    expect(results.every((r) => r.status === "generated")).toBe(true);
    expect(results[0].tries).toBe(3);
    expect(waits).toEqual([1000, 2000]); // exponential backoff
    expect(maxInFlight).toBe(1); // never two documents at once
    expect((mem.quiz_cache as { id: string }[]).map((c) => c.id).sort()).toEqual(quizDocs.map((d) => `${d}@v1`));

    const again = await warmQuizCache(store, fake, { sleep: async () => undefined });
    expect(again.every((r) => r.status === "cached")).toBe(true);
    expect(seen).toHaveLength(quizDocs.length); // no new LLM calls
  });

  it("gives up after the last try and reports the bank fallback; a bad request isn't retried", async () => {
    const always429: LlmProvider = { name: "fake", model: "x", available: true, chat: async () => Promise.reject(Object.assign(new Error("429"), { status: 429 })) };
    const r = await warmQuizCache(store, always429, { maxTries: 3, sleep: async () => undefined });
    expect(r.every((x) => x.status === "failed" && x.tries === 3)).toBe(true);
    const bad: LlmProvider = { name: "fake", model: "x", available: true, chat: async () => Promise.reject(Object.assign(new Error("401"), { status: 401 })) };
    expect((await warmQuizCache(store, bad, { sleep: async () => undefined })).every((x) => x.tries === 1)).toBe(true);
  });

  it("db:reset keeps quiz_cache: schema.sql doesn't drop it and only creates it if missing", () => {
    const schema = readFileSync("supabase/schema.sql", "utf8");
    const drop = /drop table if exists([^;]+);/.exec(schema)![1];
    expect(drop).not.toMatch(/quiz_cache/);
    expect(schema).toMatch(/create table if not exists quiz_cache/);
  });
});

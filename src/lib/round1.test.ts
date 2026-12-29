// Round 1: anonymous questions, the reading gate, the quiz timer, integrity signals and 1:1 prompts.
import { beforeEach, describe, expect, it } from "vitest";
import { rulesReport } from "@/lib/agents/insight";
import { ANON, AskBody, departmentToStore, isSafetyQuestion, publicFaq, recurringQuestions, type AnonQuestion } from "@/lib/anon";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { buildSeed, EXPECTED_PROGRESS } from "@/data/seed";
import { addJoiner } from "@/lib/server/joiners";
import { askAnonymous, escalateAnonymous, hideAnonymous, hrQuestions, replyAnonymous } from "@/lib/server/anon";
import { addReflection, markDiscussed, openMaterial, startQuiz, submitQuiz, upgradeTalkPrompts } from "@/lib/server/quiz";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "@/lib/server/store";
import type { QuizQuestion } from "@/lib/types";
import { integrityLines, minReadSeconds, readingGate, trustDetail, VERIFY } from "@/lib/verification";
import { joinerSummary } from "@/lib/views";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "off", chat: () => Promise.reject(new Error("off")) };
let mem: ReturnType<typeof freshMemory>;
let store: Store;
beforeEach(() => {
  mem = freshMemory();
  store = memoryStore(mem);
});
const rows = () => mem.anon_questions as unknown as AnonQuestion[];
const POSH = "emp_sneha__posh_pii";
const attemptRow = (id: string) => (mem.quiz_attempts as unknown as { id: string; questions: QuizQuestion[]; started_at: string; signals: unknown }[]).find((a) => a.id === id)!;
const readAll = async (seconds: number = VERIFY.READ_MAX_S) => {
  for (const docId of ["doc_posh", "doc_pii"]) await openMaterial({ actorId: "emp_sneha", docId, seconds, reachedEnd: true }, store);
};

// ------------------------------------------------------------------ A. anonymous questions
describe("anonymous questions: nothing identifying is stored", () => {
  it("the request schema drops any id the browser sends; the stored row has exactly the allowed fields", async () => {
    const body = AskBody.parse({ question: "Can I bring my dog to the office?", department: "HR", actorId: "emp_sneha", email: "sneha@acevector.example", source: "tab123", ip: "10.0.0.1" });
    expect(Object.keys(body).sort()).toEqual(["department", "question"]);
    const before = rows().length;
    expect((await askAnonymous(body, store, OFFLINE, OFFLINE)).route).toBe("queued");
    const row = rows()[before];
    // Round 2 added triage columns — still nothing about the asker (no user, email, session, tab or IP field).
    expect(Object.keys(row).sort()).toEqual(["answered_from", "board_queue", "created_at", "department", "draft_reply", "id", "me_too", "question", "replied_at", "reply", "status", "topic", "triage", "triage_reason", "triage_source"]);
    expect(row.created_at).toMatch(/^\d{4}-\d{2}-\d{2}$/); // a day, no time of day
    const text = JSON.stringify(row);
    for (const e of (await loadSnapshot(store)).employees) {
      expect(text).not.toContain(e.id);
      expect(text).not.toContain(e.email);
    }
    // No event is written for asking either (an event would carry a timestamp and a tab id).
    expect((mem.events as { action: string }[]).some((e) => e.action.startsWith("anon.asked"))).toBe(false);
  });

  it(`department is stored only when ${ANON.MIN_DEPT_GROUP}+ joiners share it`, async () => {
    const people = (await loadSnapshot(store)).employees;
    expect(departmentToStore("Technology", people)).toBeNull(); // 2 joiners
    expect(departmentToStore("Customer Success", people)).toBeNull(); // 1
    await askAnonymous({ question: "Can I bring my dog to the office?", department: "Technology" }, store, OFFLINE, OFFLINE);
    expect(rows().at(-1)!.department).toBeNull();

    await addJoiner({ actorId: "emp_meera", name: "Tara Bose", department: "Technology", designation: "Software Engineer", managerId: "emp_rahul", buddyId: "emp_karan", joiningDate: "2027-01-04" }, store);
    expect(departmentToStore("Technology", (await loadSnapshot(store)).employees)).toBe("Technology"); // now 3
    await askAnonymous({ question: "Is there a dress code for client visits?", department: "Technology" }, store, OFFLINE, OFFLINE);
    expect(rows().at(-1)!.department).toBe("Technology");
  });
});

describe("anonymous questions: safety routing", () => {
  const safety = ["My lead keeps making sexual comments, what do I do?", "I'm being harassed by a colleague", "Where do I report a POSH complaint?", "Someone threatened me after the meeting", "I feel hopeless and want to hurt myself", "My manager is bullying me"];

  it("harassment, POSH, abuse, threats and self-harm get the Internal Committee route — never stored, never in the FAQ", async () => {
    const before = rows().length;
    for (const q of safety) {
      expect(isSafetyQuestion(q), q).toBe(true);
      const r = await askAnonymous({ question: q }, store, OFFLINE, OFFLINE);
      expect(r.route).toBe("safety");
      if (r.route === "safety") expect(JSON.stringify(r.safety)).toMatch(/ic@acevector\.example.*Meera Joshi|Meera Joshi[\s\S]*ic@acevector/s);
    }
    expect(rows()).toHaveLength(before);
    const snap = await loadSnapshot(store);
    expect(JSON.stringify(snap.faq)).not.toMatch(/harass|sexual|POSH complaint|threat|hurt myself|bully/i);
    const hr = await hrQuestions({ actorId: "emp_meera" }, store);
    expect(JSON.stringify(hr)).not.toMatch(/harass|sexual|threat|hurt myself|bully/i);
  });

  it("ordinary questions aren't caught by the safety filter", () => {
    for (const q of ["How many days of earned leave do I get?", "Can I work from home on Fridays?", "Who do I ask about payroll?"]) expect(isSafetyQuestion(q), q).toBe(false);
  });
});

describe("anonymous questions: AI answer, HR queue, public FAQ, moderation", () => {
  it("covered by the documents → answered at once with citations; not covered → HR's queue only", async () => {
    const r = await askAnonymous({ question: "How many days of earned leave do I get?" }, store, OFFLINE, OFFLINE);
    expect(r.route).toBe("answered");
    if (r.route === "answered") {
      expect(r.citations.map((c) => c.title)).toContain("Leave policy summary");
      expect(r.answer).toMatch(/18 days/);
      expect(r.mode).toBe("offline");
    }
    expect(rows().at(-1)!.status).toBe("ai_answered");

    const q = await askAnonymous({ question: "Can I bring my dog to the office?" }, store, OFFLINE, OFFLINE);
    expect(q.route).toBe("queued");
    const id = rows().at(-1)!.id;
    let snap = await loadSnapshot(store);
    expect(snap.faq.some((f) => f.id === id)).toBe(false); // nothing is published without an HR reply
    expect((await hrQuestions({ actorId: "emp_meera" }, store)).pending.some((p) => p.id === id)).toBe(true);
    await expect(hrQuestions({ actorId: "emp_ananya" }, store)).rejects.toMatchObject({ status: 403 });

    await replyAnonymous({ actorId: "emp_meera", id, reply: "Not yet — pets aren't allowed in the office, but we're looking at a pet-friendly Friday." }, store);
    snap = await loadSnapshot(store);
    expect(snap.faq.find((f) => f.id === id)?.reply).toMatch(/pet-friendly/);

    await hideAnonymous({ actorId: "emp_meera", id, hidden: true }, store);
    expect((await loadSnapshot(store)).faq.some((f) => f.id === id)).toBe(false);
    await expect(replyAnonymous({ actorId: "emp_sneha", id, reply: "I am not HR but here's an answer" }, store)).rejects.toMatchObject({ status: 403 });
  });

  it("an AI-answered question can still be sent to HR, anonymously", async () => {
    const r = await askAnonymous({ question: "How many days of earned leave do I get?" }, store, OFFLINE, OFFLINE);
    if (r.route !== "answered") throw new Error("expected an answer");
    await escalateAnonymous({ id: r.id }, store);
    expect(rows().find((x) => x.id === r.id)!.status).toBe("pending");
  });

  it("the FAQ never includes pending, AI-answered or hidden questions, or replies from a later simulated day", () => {
    const base = { created_at: "2026-12-01", department: null };
    const list: AnonQuestion[] = [
      { ...base, id: "a", question: "q a", status: "answered", reply: "r", replied_at: "2026-12-10" },
      { ...base, id: "b", question: "q b", status: "pending", reply: null, replied_at: null },
      { ...base, id: "c", question: "q c", status: "ai_answered", reply: null, replied_at: null },
      { ...base, id: "d", question: "q d", status: "hidden", reply: "r", replied_at: "2026-12-10" },
      { ...base, id: "e", question: "q e", status: "answered", reply: "r", replied_at: "2026-12-30" },
    ];
    expect(publicFaq(list, "2026-12-23").map((f) => f.id)).toEqual(["a"]);
  });

  it("recurring questions are grouped, with a possible document gap, and reach the Insight agent", async () => {
    const s = buildSeed();
    const groups = recurringQuestions(s.anon_questions, s.documents);
    // 3 questions, one with a merged "Me too" (Round 2 seed). No document is about working from home: none is named
    // (the closest, "Leave policy summary", shares only a stray word).
    expect(groups[0]).toMatchObject({ count: 4, gap: { doc: null } });
    expect(groups[0].sample).toMatch(/work from home/i);
    const snap = await loadSnapshot(store);
    const report = rulesReport(snap, snap.employees.filter((e) => e.role === "joiner"), groups);
    expect(report.summary).toMatch(/Recurring anonymous questions: “Can I work from home on Fridays\?” ×4 \(possible document gap: no document covers it\)/);
    expect(report.questions?.[0].count).toBe(4);
  });
});

// ------------------------------------------------------------------ B. integrity-friendly quiz
describe("reading gate", () => {
  it("minimum reading time = words at 200 wpm, at least 20 s, at most 5 min", () => {
    expect(minReadSeconds({ body: "word ".repeat(30) })).toBe(20); // 9 s at 200 wpm → the 20 s floor
    expect(minReadSeconds({ body: "word ".repeat(100) })).toBe(30); // no longer lifted to 60 s
    expect(minReadSeconds({ body: "word ".repeat(400) })).toBe(120);
    expect(minReadSeconds({ body: "word ".repeat(5000) })).toBe(300);
  });

  it("the check stays locked until every document is scrolled to the end AND read for its minimum time", async () => {
    await expect(startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE)).rejects.toMatchObject({ status: 409 });
    // Long enough, but not scrolled to the end:
    for (const docId of ["doc_posh", "doc_pii"]) await openMaterial({ actorId: "emp_sneha", docId, seconds: 300 }, store);
    await expect(startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE)).rejects.toThrow(/scroll to the end/);
    // Scrolled to the end of POSH only:
    await openMaterial({ actorId: "emp_sneha", docId: "doc_posh", reachedEnd: true }, store);
    await expect(startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE)).rejects.toThrow(/PII & data handling: scroll to the end/);

    // A fresh store: scrolled to the end but too quickly.
    mem = freshMemory();
    store = memoryStore(mem);
    await readAll(10);
    await expect(startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE)).rejects.toThrow(/s more reading/);
    let snap = await loadSnapshot(store);
    let t = snap.tasks.find((x) => x.id === POSH)!;
    const docs = ["doc_posh", "doc_pii"].map((id) => snap.documents.find((d) => d.id === id)!);
    expect(readingGate(t, docs)).toMatchObject({ ready: false, done: 0 });

    await readAll(VERIFY.READ_MAX_S); // reading time adds up across visits
    snap = await loadSnapshot(store);
    t = snap.tasks.find((x) => x.id === POSH)!;
    expect(readingGate(t, docs)).toMatchObject({ ready: true, done: 2 });
    expect((await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE)).timeLimitS).toBe(VERIFY.QUIZ_TIME_S);
  });
});

describe("timer and shuffling", () => {
  it("options are shuffled and the answer follows its option; auto-submit with unanswered questions is graded", async () => {
    await readAll();
    const q = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
    const row = attemptRow(q.attemptId);
    for (const s of row.questions) expect(q.questions.find((p) => p.id === s.id)!.options).toEqual(s.options);
    // Auto-submit at 0: three answered (correctly), two unanswered → 3/5, not passed, no error.
    const answers = row.questions.map((x, i) => (i < 3 ? x.answer : null));
    const r = await submitQuiz({ actorId: "emp_sneha", attemptId: q.attemptId, answers, acknowledged: true }, store);
    expect(r).toMatchObject({ score: 3, total: 5, passed: false });
    expect(r.results.filter((x) => x.chosen === null)).toHaveLength(2);
  });

  it("a submission long after the limit is recorded as a signal, never a block", async () => {
    await readAll();
    const q = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
    const row = attemptRow(q.attemptId);
    row.started_at = new Date(Date.now() - (VERIFY.QUIZ_TIME_S + VERIFY.QUIZ_GRACE_S + 30) * 1000).toISOString();
    const r = await submitQuiz({ actorId: "emp_sneha", attemptId: q.attemptId, answers: row.questions.map((x) => x.answer), acknowledged: true }, store);
    expect(r.passed).toBe(true);
    expect(attemptRow(q.attemptId).signals).toMatchObject({ over_time: true });
  });
});

describe("integrity signals are recorded, never block", () => {
  it("tab switches, pastes and a fast finish show as neutral lines for managers / HR; the pass still counts", async () => {
    await readAll();
    const q = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
    const row = attemptRow(q.attemptId);
    const r = await submitQuiz({ actorId: "emp_sneha", attemptId: q.attemptId, answers: row.questions.map((x) => x.answer), acknowledged: true, tabSwitches: 2 }, store);
    expect(r.passed).toBe(true);
    await addReflection({ actorId: "emp_sneha", attemptId: q.attemptId, text: "Share files with named access only", pastes: 1 }, store);
    const snap = await loadSnapshot(store);
    const a = snap.quiz_attempts.find((x) => x.id === q.attemptId)!;
    expect(a.signals).toMatchObject({ tab_switches: 2, pastes: 1 });
    expect(integrityLines(a)).toEqual(["Left the tab 2 times", "Pasted into the reflection box once", `Finished in ${a.duration_s} s`]);
    expect(snap.tasks.find((t) => t.id === POSH)).toMatchObject({ status: "completed", verified_by: "quiz" });
  });
});

describe("1:1 prompts after a pass", () => {
  const pass = async () => {
    await readAll();
    const q = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
    return submitQuiz({ actorId: "emp_sneha", attemptId: q.attemptId, answers: attemptRow(q.attemptId).questions.map((x) => x.answer), acknowledged: true }, store);
  };

  it("template prompts at once; only the manager can tick Discussed, which shows in the evidence", async () => {
    await pass();
    let t = (await loadSnapshot(store)).tasks.find((x) => x.id === POSH)!;
    expect(t.talk_prompts).toHaveLength(3);
    expect(t.talk_source).toBe("template");
    await expect(markDiscussed({ actorId: "emp_pooja", taskId: POSH, discussed: true }, store)).rejects.toMatchObject({ status: 403 });
    await markDiscussed({ actorId: "emp_ananya", taskId: POSH, discussed: true }, store);
    const snap = await loadSnapshot(store);
    t = snap.tasks.find((x) => x.id === POSH)!;
    expect(t.discussed_by).toBe("emp_ananya");
    expect(trustDetail(t, snap.employees, snap.quiz_attempts)).toMatch(/discussed in a 1:1 with Ananya/);
  });

  it("the LLM may reword them (validated, cached per document version); a bad reply keeps the templates", async () => {
    await pass();
    const bad: LlmProvider = { name: "fake", model: "x", available: true, chat: async () => ({ content: "nope", tool_calls: [] }) };
    expect((await upgradeTalkPrompts(POSH, store, bad)).upgraded).toBe(false);
    let calls = 0;
    const good: LlmProvider = {
      name: "fake",
      model: "x",
      available: true,
      chat: async () => {
        calls++;
        return { content: JSON.stringify({ questions: ["What would you do if a colleague's joke made someone uncomfortable?", "Where do you report a concern, and what happens next?", "How would you share a customer file safely?"] }), tool_calls: [] };
      },
    };
    expect((await upgradeTalkPrompts(POSH, store, good)).upgraded).toBe(true);
    expect((await loadSnapshot(store)).tasks.find((x) => x.id === POSH)!.talk_source).toBe("llm");
    expect((mem.quiz_cache as { id: string }[]).map((c) => c.id)).toEqual(expect.arrayContaining(["talk:doc_posh@v1", "talk:doc_pii@v1"]));
    expect(calls).toBe(2);
  });
});

describe("progress table unchanged by round 1", () => {
  it("75 / 45 / 90 / 35 / 60 on the dashboard path", async () => {
    const snap = await loadSnapshot(store);
    const shown = Object.fromEntries(Object.keys(EXPECTED_PROGRESS).map((id) => [id, joinerSummary(snap, snap.employees.find((e) => e.id === id)!).progress]));
    expect(shown).toEqual(EXPECTED_PROGRESS);
  });
});

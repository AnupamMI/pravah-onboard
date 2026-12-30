// Round 2: review pack, weekly pulse, Day-1 calendar, document quality, anonymous triage + guards, AI usage controls.
import { beforeEach, describe, expect, it } from "vitest";
import { EXPECTED_PROGRESS } from "@/data/seed";
import { isSafetyQuestion, publicFaq, type AnonQuestion } from "@/lib/anon";
import { AI_LIMITS, BUDGET_REASON, summariseUsage, type UsageRow } from "@/lib/aiUsage";
import type { ChatMessage, LlmProvider } from "@/lib/assistant/llm-types";
import { countOne, remainingToday } from "@/lib/client/anonLimit";
import { mostMissed, type AttemptRow } from "@/lib/docQuality";
import { computeHealth } from "@/lib/health";
import { buildIcs, day1Events, escapeText, istToUtc } from "@/lib/ics";
import { lowPulseStreak, pulseDue, weekStart } from "@/lib/pulse";
import { buildReviewPack, canSeeReview, reviewEligible, rulesReviewSummary } from "@/lib/review";
import { findDuplicate, isVague, rulesFirst } from "@/lib/triage";
import type { Employee, Pulse } from "@/lib/types";
import { minReadSeconds, VERIFY } from "@/lib/verification";
import { joinerSummary } from "@/lib/views";
import { anonKey, anonThrottle, budgetExhausted, cacheGet, cacheSet, takeUserQuota, trackLlm, usageSummary } from "@/lib/server/ai";
import { askAnonymous, askAnonymousThrottled, classifyRest, hrQuestions, moderateAnonymous, questionInsights, replyAnonymous } from "@/lib/server/anon";
import { submitPulse } from "@/lib/server/pulse";
import { reviewSummary } from "@/lib/server/review";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "@/lib/server/store";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "off", chat: () => Promise.reject(new Error("off")) };
/** A fake LLM that counts its calls. */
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
beforeEach(() => {
  mem = freshMemory();
  store = memoryStore(mem);
});
const rows = () => mem.anon_questions as unknown as AnonQuestion[];
const ask = (question: string, llm: LlmProvider = OFFLINE, small: LlmProvider = OFFLINE) => askAnonymous({ question, department: "HR" }, store, llm, small);

// ------------------------------------------------------------------ 0. tweaks
describe("reading gate floor", () => {
  it("minimum reading time has a 20 s floor (no longer 60 s)", () => {
    expect(VERIFY.READ_MIN_S).toBe(20);
    expect(minReadSeconds({ body: "short policy text" })).toBe(20);
    expect(minReadSeconds({ body: "word ".repeat(200) })).toBe(60); // 200 words at 200 wpm
  });
});

// ------------------------------------------------------------------ A. review pack
describe("90-day review pack", () => {
  it("Rohan (Day 84) is eligible; the pack is compiled from the data", async () => {
    const snap = await loadSnapshot(store);
    const rohan = snap.employees.find((e) => e.id === "emp_rohan")!;
    const sneha = snap.employees.find((e) => e.id === "emp_sneha")!;
    expect(reviewEligible(rohan, snap.today)).toBe(true);
    expect(reviewEligible(sneha, snap.today)).toBe(false);
    const pack = buildReviewPack(snap, rohan.id)!;
    expect(pack.joiner.day).toBe(84);
    expect(pack.progress).toBe(90);
    expect(pack.phases.map((p) => p.key)).toEqual(["pre", "onboarding", "post"]);
    expect(pack.evidence.completed).toBe(pack.evidence.verified + pack.evidence.selfReported);
    expect(pack.checks.find((c) => c.title.startsWith("Business Orientation"))).toMatchObject({ score: 4, total: 5, passed: true, attempts: 1 });
    expect(pack.feedback.some((f) => f.quote.includes("closed two hires"))).toBe(true);
    expect(pack.pulse.trend.map((t) => t.score)).toEqual([5, 5, 4, 5, 5]);
    expect(pack.pulse.label).toBe("steady");
    expect(pack.history.length).toBeGreaterThanOrEqual(6);
    expect(pack.history[pack.history.length - 1]).toMatchObject({ day: 84, score: pack.health.score });
    expect(pack.open.some((o) => /90/.test(o.title))).toBe(true);
    const s = rulesReviewSummary(pack);
    expect(s.strengths.length).toBeGreaterThan(0);
    expect(s.talkingPoints).toHaveLength(3);
  });

  it("only HR and the joiner's manager can open it; the AI summary falls back to rules and is cached", async () => {
    const snap = await loadSnapshot(store);
    const by = (id: string) => snap.employees.find((e) => e.id === id)!;
    expect(canSeeReview(by("emp_ananya"), by("emp_rohan"))).toBe(true);
    expect(canSeeReview(by("emp_vikram"), by("emp_rohan"))).toBe(false);
    await expect(reviewSummary({ actorId: "emp_vikram", joinerId: "emp_rohan" }, store, OFFLINE)).rejects.toMatchObject({ status: 403 });
    expect((await reviewSummary({ actorId: "emp_meera", joinerId: "emp_rohan" }, store, OFFLINE)).source).toBe("rules");
    const llm = fake(() => JSON.stringify({ strengths: ["Closed two hires on his own."], watch_outs: [], talking_points: ["What helped most?", "What would you change?", "What next quarter?"] }));
    const a = await reviewSummary({ actorId: "emp_meera", joinerId: "emp_rohan" }, store, llm.provider);
    const b = await reviewSummary({ actorId: "emp_ananya", joinerId: "emp_rohan" }, store, llm.provider);
    expect([a.source, a.cached, b.cached, llm.state.calls]).toEqual(["llm", false, true, 1]);
  });
});

// ------------------------------------------------------------------ B. weekly pulse
describe("weekly pulse", () => {
  const joiner = (over: Partial<Employee> = {}): Employee => ({ id: "emp_x", name: "X Y", department: "HR", designation: "Associate", manager_id: null, buddy_id: null, joining_date: "2026-11-01", role: "joiner", email: "x@acevector.example", ...over });
  const p = (week: string, score: number): Pulse => ({ id: `p_${week}`, employee_id: "emp_x", week_start: week, score, blocker: null, created_at: week });

  it("low pulse two weeks running is a health signal: at most Watch", () => {
    const today = "2026-12-23";
    const fine = computeHealth(joiner(), [], [], today, [], []);
    expect(fine.band).toBe("on_track");
    const low = computeHealth(joiner(), [], [], today, [], [p("2026-12-07", 2), p("2026-12-14", 1)]);
    expect(low.signals.find((s) => s.key === "pulse")).toBeTruthy();
    expect(low.band).toBe("watch");
    expect(100 - low.score).toBe(-low.signals.reduce((s, x) => s + x.points, 0)); // "Why?" still adds up
    // One low week, or a recovery, is not a signal.
    expect(lowPulseStreak([p("2026-12-07", 4), p("2026-12-14", 2)], "emp_x", today)).toBeNull();
    expect(lowPulseStreak([p("2026-12-07", 2), p("2026-12-14", 4)], "emp_x", today)).toBeNull();
  });

  it("seeded scenarios: Sneha trending down gets the signal, Rohan steady high doesn't", async () => {
    const snap = await loadSnapshot(store);
    const h = (id: string) => joinerSummary(snap, snap.employees.find((e) => e.id === id)!).health;
    expect(h("emp_sneha").signals.some((s) => s.key === "pulse")).toBe(true);
    expect(h("emp_rohan").signals.some((s) => s.key === "pulse")).toBe(false);
    expect(h("emp_rohan").band).toBe("on_track");
  });

  it("one pulse per week (giving it again replaces it); weeks start on Monday", async () => {
    expect(weekStart("2026-12-23")).toBe("2026-12-21");
    let snap = await loadSnapshot(store);
    expect(pulseDue(snap.pulses, "emp_sneha", snap.employees.find((e) => e.id === "emp_sneha")!.joining_date, snap.today)).toBe(true);
    await submitPulse({ actorId: "emp_sneha", score: 2, blocker: "No KRA yet" }, store);
    await submitPulse({ actorId: "emp_sneha", score: 3, blocker: null }, store);
    snap = await loadSnapshot(store);
    const mine = snap.pulses.filter((x) => x.employee_id === "emp_sneha" && x.week_start === "2026-12-21");
    expect(mine).toHaveLength(1);
    expect(mine[0].score).toBe(3);
    await expect(submitPulse({ actorId: "emp_ananya", score: 4 }, store)).rejects.toMatchObject({ status: 403 });
  });
});

// ------------------------------------------------------------------ C. Day-1 calendar
describe(".ics calendar file", () => {
  it("is valid RFC 5545: CRLF lines, UTC times from IST, escaped text, folded long lines", () => {
    expect(istToUtc("2027-01-04", "09:30")).toBe("20270104T040000Z");
    expect(escapeText("Room 4, floor 2; bring ID\nthanks")).toBe("Room 4\\, floor 2\\; bring ID\\nthanks");
    const ics = buildIcs([{ uid: "a@x", title: "Day 1, AceVector", date: "2027-01-04", start: "09:30", end: "17:30", description: "x".repeat(200) }], new Date("2026-12-23T10:00:00Z"));
    const lines = ics.split("\r\n");
    expect(lines[0]).toBe("BEGIN:VCALENDAR");
    expect(lines).toContain("VERSION:2.0");
    expect(lines).toContain("DTSTART:20270104T040000Z");
    expect(lines).toContain("DTEND:20270104T120000Z");
    expect(lines).toContain("SUMMARY:Day 1\\, AceVector");
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "").includes("\n")).toBe(false);
    for (const l of lines) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    expect(lines.filter((l) => l === "BEGIN:VEVENT").length).toBe(lines.filter((l) => l === "END:VEVENT").length);
  });

  it("Day 1, buddy lunch and KRA meeting come from the joiner's own plan", async () => {
    const snap = await loadSnapshot(store);
    const aarav = snap.employees.find((e) => e.id === "emp_aarav")!;
    const ev = day1Events(aarav, snap.tasks.filter((t) => t.employee_id === aarav.id), snap.employees);
    expect(ev.map((e) => e.title.split(",")[0])).toEqual(["Day 1 at AceVector", "Lunch with your buddy", "KRA conversation with Rahul Verma"]);
    expect(ev[0].date).toBe(aarav.joining_date);
  });
});

// ------------------------------------------------------------------ D. document quality
describe("document quality: most-missed questions", () => {
  it("computes % missed per question from the seeded attempts", async () => {
    const snap = await loadSnapshot(store);
    const unclear = mostMissed(mem.quiz_attempts as unknown as AttemptRow[], snap.documents, snap.today);
    const leave = unclear.find((u) => u.doc_id === "doc_leave")!;
    expect(leave.missed[0]).toMatchObject({ id: "doc_leave__b3", answers: 5, missed: 4, pct: 80, section: "How to apply" });
    expect(unclear[0].doc_id).toBe("doc_leave"); // worst first
    expect(unclear.find((u) => u.doc_id === "doc_posh")?.missed[0]).toMatchObject({ id: "doc_posh__b3", pct: 50 });
    expect(leave.fix).toMatch(/How to apply/);
  });

  it("unanswered counts as missed; too few answers isn't flagged", () => {
    const q = { id: "q1", q: "Q?", options: ["a", "b"], answer: 0, explanation: "", source: { doc_id: "d", section: "S", quote: "a" } };
    const at = (answer: number | null): AttemptRow => ({ questions: [q], answers: [answer], submitted_at: "2026-12-01T10:00:00Z", on_date: "2026-12-01" });
    expect(mostMissed([at(null), at(1)], [], "2026-12-23")).toEqual([]); // 2 answers < MIN_ANSWERS
    expect(mostMissed([at(null), at(1), at(0)], [], "2026-12-23")[0].missed[0]).toMatchObject({ missed: 2, pct: 67 });
  });
});

// ------------------------------------------------------------------ E / E2. triage, guards, moderation
describe("anonymous triage: each class", () => {
  it("answered_by_docs: a private answer with citations, no HR involvement", async () => {
    const r = await ask("How many days of earned leave do I get a year?");
    expect(r.route).toBe("answered");
    const row = rows()[rows().length - 1];
    expect(row).toMatchObject({ status: "ai_answered", triage: "answered_by_docs", topic: "leave" });
    expect(row.answered_from).toMatch(/Leave policy/);
    expect(row.board_queue?.[0]).toMatch(/^Helpdesk: answered from Leave policy summary/);
  });

  it("needs_detail: too short or vague → ask back, nothing stored", async () => {
    const before = rows().length;
    for (const q of ["Help?", "I have a question", "what about this"]) expect((await ask(q)).route).toBe("needs_detail");
    expect(isVague("Leave")).toBe(true);
    expect(rows().length).toBe(before);
  });

  it("spam_or_abuse: held, never public, shown in HR's Held tab", async () => {
    expect((await ask("Earn money fast, click here https://spam.example")).route).toBe("held");
    expect((await ask("Why is HR so stupid hr people")).route).toBe("held");
    const snap = await loadSnapshot(store);
    expect(snap.faq.some((f) => /spam|stupid/.test(f.question))).toBe(false);
    const hr = await hrQuestions({ actorId: "emp_meera" }, store);
    expect(hr.held).toHaveLength(2);
    expect(hr.pending.some((q) => /spam|stupid/.test(q.question))).toBe(false);
  });

  it("duplicate: merged with a Me too count; HR's queue is sorted by Me too", async () => {
    const r = await ask("Is there a work from home policy for my first month?");
    expect(r).toMatchObject({ route: "queued", meToo: 3 }); // the seed already has one "Me too"
    expect(rows().find((q) => q.id === "anq_4")!.me_too).toBe(3);
    const hr = await hrQuestions({ actorId: "emp_meera" }, store);
    expect(hr.pending[0].id).toBe("anq_4");
    // A duplicate of a question HR already answered gets that public answer.
    expect((await ask("Can I work from home on Fridays?")).route).toBe("public_answer");
  });

  it("needs_hr: queued with the reason and a draft (rules without the model)", async () => {
    const r = await ask("Will the company help with my relocation since my family is moving from Pune?");
    expect(r).toMatchObject({ route: "queued", reason: "depends on personal situation" });
    const row = rows()[rows().length - 1];
    expect(row).toMatchObject({ status: "pending", triage: "needs_hr", triage_source: "rules" });
    expect(row.draft_reply).toMatch(/Meera Joshi/);
  });

  it("ic_route: harassment questions are never stored or queued — even past every limit", async () => {
    const before = rows().length;
    expect((await ask("My colleague keeps harassing me after work, what do I do?")).route).toBe("safety");
    for (let i = 0; i < AI_LIMITS.ANON_SERVER_PER_DAY + 2; i++) await anonThrottle("10.0.0.9", undefined, undefined, store);
    expect((await askAnonymousThrottled({ question: "Someone is threatening me", department: null }, "10.0.0.9", store)).route).toBe("safety");
    expect(rows().length).toBe(before);
    expect(isSafetyQuestion("POSH complaint")).toBe(true);
  });

  it("the small model decides what the rules can't (cached), and can hold abuse the keywords missed", async () => {
    const small = fake(() => JSON.stringify({ class: "needs_hr", reason: "sensitive", draft: "Thanks — please talk to Meera privately. In general: [add the rule]." }));
    const q = "Is it possible to change teams if I don't get along with my lead?";
    expect(await ask(q, OFFLINE, small.provider)).toMatchObject({ route: "queued", reason: "personal or sensitive" });
    expect(rows()[rows().length - 1]).toMatchObject({ triage_source: "llm", draft_reply: expect.stringContaining("Meera") });
    const snap = await loadSnapshot(store);
    const docs = snap.documents.filter((d) => !d.department || d.department === "HR"); // as askAnonymous filters them
    const found = rulesFirst(q, [], docs);
    await classifyRest(q, "found" in found ? found.found : (undefined as never), docs, small.provider, store);
    expect(small.state.calls).toBe(1); // second classification came from the cache
    const rude = fake(() => JSON.stringify({ class: "spam_or_abuse", reason: null, draft: null }));
    expect((await ask("You people are useless and so is this onboarding nonsense", OFFLINE, rude.provider)).route).toBe("held");
  });

  it("rules-first: short, spam and duplicate questions never reach the model", async () => {
    const small = fake(() => "{}");
    const full = fake(() => "answer");
    await ask("Help?", full.provider, small.provider);
    await ask("Buy now at www.cheap.example", full.provider, small.provider);
    await ask("Is there a work from home policy for the first month?", full.provider, small.provider);
    expect([small.state.calls, full.state.calls]).toEqual([0, 0]);
    expect(findDuplicate("Can I work from home on Fridays", rows())?.id).toBe("anq_1");
  });
});

describe("no FAQ publish without HR approval", () => {
  it("queued and AI-drafted questions stay private until HR approves; placeholders block publishing", async () => {
    await ask("Will the company help with my relocation since my family is moving from Pune?");
    const row = rows()[rows().length - 1];
    let snap = await loadSnapshot(store);
    expect(snap.faq.some((f) => f.id === row.id)).toBe(false);
    expect(publicFaq(rows(), snap.today).some((f) => f.id === row.id)).toBe(false);
    await expect(replyAnonymous({ actorId: "emp_meera", id: row.id, reply: row.draft_reply! }, store)).rejects.toThrow(/placeholder/);
    await expect(replyAnonymous({ actorId: "emp_aarav", id: row.id, reply: "We cover relocation up to a fixed amount." }, store)).rejects.toMatchObject({ status: 403 });
    await replyAnonymous({ actorId: "emp_meera", id: row.id, reply: "Relocation support is agreed in your offer letter; write to Meera for your case." }, store);
    snap = await loadSnapshot(store);
    expect(snap.faq.some((f) => f.id === row.id)).toBe(true);
    await moderateAnonymous({ actorId: "emp_meera", id: row.id, action: "spam" }, store);
    snap = await loadSnapshot(store);
    expect(snap.faq.some((f) => f.id === row.id)).toBe(false);
  });

  it("AI-answered questions are still counted in the topic insights", async () => {
    await ask("How many days of earned leave do I get a year?");
    const i = questionInsights(rows());
    expect(i.answeredByDocs).toBeGreaterThanOrEqual(2); // seeded payslip + this one
    expect(i.topics.find((t) => t.id === "leave")!.byDocs).toBe(1);
    expect(i.total).toBe(rows().filter((r) => r.status !== "held").reduce((s, r) => s + (r.me_too ?? 1), 0));
  });
});

describe("anonymous rate limits", () => {
  it("3 a day per browser (localStorage), reset the next day; storage errors don't break it", () => {
    const m = new Map<string, string>();
    const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(remainingToday(s, 3, "2026-12-23")).toBe(3);
    countOne(s, "2026-12-23");
    countOne(s, "2026-12-23");
    countOne(s, "2026-12-23");
    expect(remainingToday(s, 3, "2026-12-23")).toBe(0);
    expect(remainingToday(s, 3, "2026-12-24")).toBe(3);
    const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect(() => countOne(broken)).not.toThrow();
    expect(remainingToday(broken, 3)).toBe(3);
  });

  it("the server throttle (database counter, hashed address) stops normal questions past its limit", async () => {
    const take = (ip: string) => anonThrottle(ip, undefined, undefined, store);
    for (let i = 0; i < AI_LIMITS.ANON_SERVER_PER_DAY; i++) expect((await take("10.1.1.1")).ok).toBe(true);
    expect((await take("10.1.1.1")).ok).toBe(false);
    expect((await take("10.1.1.2")).ok).toBe(true);
    await expect(askAnonymousThrottled({ question: "Where do I park my bike at the office?", department: null }, "10.1.1.1", store)).rejects.toMatchObject({ status: 429 });
    // The counter row holds no address: only a daily-salted HMAC.
    const ids = (mem.ai_usage as { id: string }[]).map((r) => r.id).join(" ");
    expect(ids).not.toContain("10.1.1");
    expect(ids).toContain(anonKey("10.1.1.1", new Date().toISOString().slice(0, 10)));
  });
});

// ------------------------------------------------------------------ G. AI usage controls
describe("AI usage controls", () => {
  it("a cache hit makes no LLM call (anonymous document answers)", async () => {
    const full = fake(() => "You get 18 days of earned leave a year (Leave policy summary).");
    const a = await ask("How many days of earned leave do I get a year?", full.provider);
    const b = await ask("How many days of earned leave do I get per year?", full.provider); // merged duplicate, same answer
    expect(a).toMatchObject({ route: "answered", cached: false, mode: "llm" });
    expect(b).toMatchObject({ route: "answered", cached: true });
    expect(full.state.calls).toBe(1);
    const usage = summariseUsage(mem.ai_usage as unknown as UsageRow[], new Date().toISOString().slice(0, 10), 600);
    expect(usage.byFeature.find((f) => f.feature === "anonymous")!.cacheHits).toBe(1);
  });

  it("cache entries expire", async () => {
    const now = new Date("2026-12-23T10:00:00Z");
    await cacheSet("k1", "assistant", { a: 1 }, 24, store, now);
    expect(await cacheGet("k1", "assistant", store, new Date("2026-12-24T09:00:00Z"))).toEqual({ a: 1 });
    expect(await cacheGet("k1", "assistant", store, new Date("2026-12-24T11:00:00Z"))).toBeNull();
  });

  it("per-person daily limit: 20 assistant questions, then a friendly no", async () => {
    for (let i = 0; i < AI_LIMITS.ASSISTANT_PER_USER; i++) expect((await takeUserQuota("emp_sneha", "assistant", AI_LIMITS.ASSISTANT_PER_USER, store)).ok).toBe(true);
    expect(await takeUserQuota("emp_sneha", "assistant", AI_LIMITS.ASSISTANT_PER_USER, store)).toMatchObject({ ok: false, used: 20 });
    expect((await takeUserQuota("emp_aarav", "assistant", AI_LIMITS.ASSISTANT_PER_USER, store)).ok).toBe(true);
    expect((await usageSummary(store)).calls).toBe(0); // per-person counters aren't LLM calls
  });

  it("global budget: past the daily limit every call falls back (no request is made) with the daily-limit reason", async () => {
    const inner = fake(() => "ok");
    const llm = trackLlm(inner.provider, "triage", store, 2);
    await llm.chat([], []);
    await llm.chat([], []);
    await expect(llm.chat([], [])).rejects.toThrow(BUDGET_REASON);
    expect(inner.state.calls).toBe(2);
    expect(await budgetExhausted(store, 2)).toBe(true);
    const s = summariseUsage(mem.ai_usage as unknown as UsageRow[], new Date().toISOString().slice(0, 10), 2);
    expect(s).toMatchObject({ calls: 2, tokensIn: 200, tokensOut: 40, fallbacks: 1, exhausted: true });
    // With the budget gone, triage still works — by the rules.
    const r = await askAnonymous({ question: "Will the company help with my relocation since my family is moving from Pune?", department: null }, store, OFFLINE, llm);
    expect(r).toMatchObject({ route: "queued", reason: "depends on personal situation" });
  });
});

describe("progress table unchanged by round 2", () => {
  it("pulses and seeded attempts don't move progress: 75 / 45 / 90 / 35 / 60", async () => {
    const snap = await loadSnapshot(store);
    const shown = Object.fromEntries(Object.keys(EXPECTED_PROGRESS).map((id) => [id, joinerSummary(snap, snap.employees.find((e) => e.id === id)!).progress]));
    expect(shown).toEqual(EXPECTED_PROGRESS);
    expect(snap.pulses.length).toBeGreaterThan(10);
    expect(snap.quiz_attempts.length).toBeGreaterThan(5);
  });
});

// Atomic writes, part 2: knowledge-check submission (attempt + task + event) and agent-run results (proposals +
// board messages + event) are written together or not at all; stale or concurrent writes never overwrite a change.
import { beforeEach, describe, expect, it } from "vitest";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import type { AgentMessage, Nudge, QuizQuestion, Task } from "@/lib/types";
import { VERIFY } from "@/lib/verification";
import { TASK_CONFLICT } from "@/lib/server/actions";
import { canonicalJson } from "@/lib/agents/coordinator";
import { runAgents } from "@/lib/server/agents";
import { approveNudge } from "@/lib/server/approvals";
import { openMaterial, startQuiz, submitQuiz } from "@/lib/server/quiz";
import { freshMemory, memoryStore, StoreConflict, type EventRow, type Store, type Table } from "@/lib/server/store";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "off", chat: () => Promise.reject(new Error("off")) };
const POSH = "emp_sneha__posh_pii";
let mem: ReturnType<typeof freshMemory>;
let store: Store;
beforeEach(() => {
  mem = freshMemory();
  store = memoryStore(mem);
});
const task = (id: string) => (mem.tasks as unknown as Task[]).find((t) => t.id === id)!;
const attempt = (id: string) => (mem.quiz_attempts as unknown as { id: string; questions: QuizQuestion[]; submitted_at: string | null }[]).find((a) => a.id === id)!;
const events = (since: number) => mem.events.slice(since) as unknown as EventRow[];
const ev = (over: Partial<EventRow> = {}): EventRow => ({ actor: "emp_sneha", action: "test", entity: "task", entity_id: POSH, before: null, after: null, source: null, on_date: "2026-12-23", ...over });
/** Reads of these tables come from a copy taken now, for the next `times` reads: what a request sees if another one wrote in between. */
function staleReads(tables: Table[], times = Infinity): Store {
  const copy = new Map(tables.map((t) => [t, structuredClone(mem[t])]));
  const left = new Map(tables.map((t) => [t, times]));
  return {
    ...store,
    all: async <T,>(t: Table) => {
      if (copy.has(t) && left.get(t)! > 0) {
        left.set(t, left.get(t)! - 1);
        return structuredClone(copy.get(t)) as T[];
      }
      return store.all<T>(t);
    },
  };
}

async function readyQuiz() {
  for (const docId of ["doc_posh", "doc_pii"]) await openMaterial({ actorId: "emp_sneha", docId, seconds: VERIFY.READ_MAX_S, reachedEnd: true }, store);
  const q = await startQuiz({ actorId: "emp_sneha", taskId: POSH }, store, OFFLINE);
  const correct = attempt(q.attemptId).questions.map((x) => x.answer);
  return { id: q.attemptId, correct };
}

describe("knowledge check: attempt + task + event in one write", () => {
  it("a pass writes the attempt, completes the task (Verified) and logs exactly one attempt event", async () => {
    const q = await readyQuiz();
    const before = mem.events.length;
    const r = await submitQuiz({ actorId: "emp_sneha", attemptId: q.id, answers: q.correct, acknowledged: true }, store);
    expect(r.passed).toBe(true);
    expect(attempt(q.id).submitted_at).toBeTruthy();
    expect(task(POSH)).toMatchObject({ status: "completed", verified_by: "quiz", talk_source: "template" });
    expect(events(before).filter((e) => e.action === "quiz.attempted")).toHaveLength(1);
  });

  it("a fail writes the attempt and its event, and leaves the task alone", async () => {
    const q = await readyQuiz();
    const status = task(POSH).status;
    const before = mem.events.length;
    const r = await submitQuiz({ actorId: "emp_sneha", attemptId: q.id, answers: q.correct.map(() => null), acknowledged: true }, store);
    expect(r.passed).toBe(false);
    expect(attempt(q.id).submitted_at).toBeTruthy();
    expect(task(POSH).status).toBe(status);
    expect(events(before).map((e) => e.action)).toEqual(["quiz.attempted"]);
  });

  it("the same attempt submitted twice at once: one is graded, the other gets 409; one event", async () => {
    const q = await readyQuiz();
    const before = mem.events.length;
    const send = () => submitQuiz({ actorId: "emp_sneha", attemptId: q.id, answers: q.correct, acknowledged: true }, store);
    const results = await Promise.allSettled([send(), send()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ status: 409, message: /already submitted/ });
    expect(events(before).filter((e) => e.action === "quiz.attempted")).toHaveLength(1);
  });

  it("the task changed after the submission read it → 409, the attempt stays unsubmitted, no event", async () => {
    const q = await readyQuiz();
    const stale = staleReads(["tasks"]);
    task(POSH).status = "completed"; // e.g. HR marked it done meanwhile
    task(POSH).completed_at = "2026-12-23T09:00:00Z";
    const before = mem.events.length;
    await expect(submitQuiz({ actorId: "emp_sneha", attemptId: q.id, answers: q.correct, acknowledged: true }, stale)).rejects.toMatchObject({ status: 409, conflict: true, message: TASK_CONFLICT });
    expect(attempt(q.id).submitted_at).toBeNull();
    expect(mem.events.length).toBe(before);
  });

  it("an event that can't be written means neither the attempt nor the task is written", async () => {
    const q = await readyQuiz();
    const status = task(POSH).status;
    await expect(store.submitQuiz({ attemptId: q.id, attemptPatch: { submitted_at: "2026-12-23T10:00:00Z", score: 5 }, task: { id: POSH, expected: status, patch: { status: "completed" } }, event: ev({ actor: "" }) })).rejects.toThrow(/actor is required/);
    expect(attempt(q.id).submitted_at).toBeNull();
    expect(task(POSH).status).toBe(status);
  });
});

describe("agent runs: proposals + board messages + event in one write", () => {
  const nudges = () => mem.nudges as unknown as Nudge[];
  const runEnds = () => (mem.agent_messages as unknown as AgentMessage[]).filter((m) => (m.content as { type?: string }).type === "run_end");
  const run = (s: Store = store) => runAgents({ trigger: "manual", actorId: "emp_meera" }, s, OFFLINE);

  it("a run writes its proposals, one run-end message and one agents.run event, with matching counts", async () => {
    const before = mem.events.length;
    const r = await run();
    expect(r.created).toBeGreaterThan(0);
    expect(nudges().filter((n) => n.run_id === r.run_id && n.status === "proposed")).toHaveLength(r.created);
    expect(runEnds().filter((m) => m.run_id === r.run_id)).toHaveLength(1);
    const runEvents = events(before).filter((e) => e.action === "agents.run");
    expect(runEvents).toHaveLength(1);
    expect(runEvents[0].after).toMatchObject({ created: r.created, updated: r.updated, closed: r.closed });
  });

  it("idempotency is unchanged: a second run with nothing new creates no duplicates", async () => {
    await run();
    const open = nudges().filter((n) => n.status === "proposed").length;
    const r2 = await run();
    expect(r2.created).toBe(0);
    expect(nudges().filter((n) => n.status === "proposed")).toHaveLength(open);
  });

  it("an event or message that can't be written means no proposal is written", async () => {
    const n0 = mem.nudges.length;
    const m0 = mem.agent_messages.length;
    const row = { id: "ng_x", employee_id: "emp_priya", task_id: null, reason: "x", status: "proposed", kind: "reminder" };
    await expect(store.writeAgentRun({ closes: [], updates: [], inserts: [row], messages: [{ run_id: "r", from_agent: "coordinator", to_agent: "queue", content: {} }], events: [ev({ action: "" })] })).rejects.toThrow();
    await expect(store.writeAgentRun({ closes: [], updates: [], inserts: [row], messages: [{ run_id: "", from_agent: "coordinator", to_agent: "queue", content: {} }], events: [ev()] })).rejects.toThrow();
    expect(mem.nudges.length).toBe(n0);
    expect(mem.agent_messages.length).toBe(m0);
  });

  it("an open proposal with the same key appearing meanwhile → StoreConflict, nothing written", async () => {
    await run();
    const open = nudges().find((n) => n.status === "proposed")!;
    const n0 = mem.nudges.length;
    const e0 = mem.events.length;
    await expect(store.writeAgentRun({ closes: [], updates: [], inserts: [{ ...structuredClone(open), id: "ng_dup" }], messages: [], events: [ev({ action: "agents.run" })] })).rejects.toBeInstanceOf(StoreConflict);
    expect(mem.nudges.length).toBe(n0);
    expect(mem.events.length).toBe(e0);
  });

  it("a person decided a proposal after the run read it → the run re-plans and never overwrites the decision", async () => {
    await run();
    const target = nudges().find((n) => n.status === "proposed" && n.kind === "reminder")!;
    // The run will read this stale copy once: the proposal still open, with an older summary → it plans a refresh.
    const copy = mem.nudges.find((n) => n.id === target.id)!;
    const realSummary = copy.summary;
    copy.summary = "an older summary";
    const stale = staleReads(["nudges"], 1);
    copy.summary = realSummary;
    const decider = target.employee_id === "emp_aarav" ? "emp_rahul" : target.employee_id === "emp_priya" ? "emp_neha" : "emp_ananya";
    await approveNudge({ actorId: decider, nudgeId: target.id }, store); // the person, in between
    const before = mem.events.length;
    const r = await run(stale);
    const after = nudges().find((n) => n.id === target.id)!;
    expect(after).toMatchObject({ status: "sent", decided_by: decider });
    const runEvent = events(before).find((e) => e.action === "agents.run")!;
    expect(runEvent.after).toMatchObject({ replanned: 1 });
    expect(runEnds().filter((m) => m.run_id === r.run_id)).toHaveLength(1); // one run-end, from the attempt that was written
  });

  it("a human-edited draft is never overwritten by a refresh", async () => {
    await run();
    const target = nudges().find((n) => n.status === "proposed")!;
    target.draft_text = "Edited by a person.";
    target.draft_source = "edited";
    await store.writeAgentRun({ closes: [], updates: [{ id: target.id, patch: { summary: "new summary", draft_text: "agent wording", draft_source: "template" } }], inserts: [], messages: [], events: [ev({ action: "agents.run" })] });
    expect(nudges().find((n) => n.id === target.id)).toMatchObject({ summary: "new summary", draft_text: "Edited by a person.", draft_source: "edited" });
  });
});

describe("proposal details compare regardless of key order", () => {
  /** Postgres jsonb returns object keys shorter-first, then bytewise — not the order they were written in. */
  const jsonbOrder = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(jsonbOrder);
    if (v && typeof v === "object") {
      const keys = Object.keys(v).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
      return Object.fromEntries(keys.map((k) => [k, jsonbOrder((v as Record<string, unknown>)[k])]));
    }
    return v;
  };
  /** The memory store, but proposals read back the way Supabase returns them. */
  const supabaseLike = (): Store => ({
    ...store,
    all: async <T,>(t: Table) => {
      const rows = await store.all<Record<string, unknown>>(t);
      return (t === "nudges" ? rows.map((r) => ({ ...r, signals: jsonbOrder(r.signals), proposed_changes: jsonbOrder(r.proposed_changes) })) : rows) as T[];
    },
  });
  const twice = async (s: Store) => {
    const r1 = await runAgents({ trigger: "manual", actorId: "emp_meera" }, s, OFFLINE);
    const r2 = await runAgents({ trigger: "manual", actorId: "emp_meera" }, s, OFFLINE);
    return { r1, r2 };
  };

  it("canonicalJson ignores key order at every level, keeps array order", () => {
    expect(canonicalJson({ b: 1, a: { d: [2, 1], c: null } })).toBe(canonicalJson({ a: { c: null, d: [2, 1] }, b: 1 }));
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]));
    expect(canonicalJson({ a: 1, b: undefined })).toBe(canonicalJson({ a: 1 }));
  });

  it("memory store: a second run with no data change reports 0 new, 0 updated, 0 closed", async () => {
    const { r1, r2 } = await twice(store);
    expect(r1.created).toBeGreaterThan(0);
    expect({ created: r2.created, updated: r2.updated, closed: r2.closed }).toEqual({ created: 0, updated: 0, closed: 0 });
  });

  it("Supabase-style reads (jsonb key order): a second run still reports 0 new, 0 updated, 0 closed", async () => {
    const s = supabaseLike();
    // The reordering really changes the text, so a plain JSON.stringify comparison would see every proposal as changed.
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, s, OFFLINE);
    const raw = (mem.nudges as unknown as Nudge[]).filter((n) => n.status === "proposed");
    expect(raw.some((n) => JSON.stringify(n.signals) !== JSON.stringify(jsonbOrder(n.signals)))).toBe(true);
    const r2 = await runAgents({ trigger: "manual", actorId: "emp_meera" }, s, OFFLINE);
    expect({ created: r2.created, updated: r2.updated, closed: r2.closed }).toEqual({ created: 0, updated: 0, closed: 0 });
  });
});

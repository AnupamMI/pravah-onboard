// Functional Business Overview: the source document "How AceVector's business and products fit together" (fictional,
// in the documents store), a 2-minute summary and a knowledge check. Summary: the AI writes it, a code check keeps its
// numbers to the document's, a second model reviews it; else the rules summary (the document's own points). Questions:
// the existing pipeline (generateQuestions + grounding check, then a second-model review), else the pre-written bank.
// Both are made on demand and saved (doc_summaries, quiz_cache), never on reset. Passing the check verifies the
// joiner's "Functional Business Overview" activity.
import "server-only";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { parseJsonObject } from "@/lib/agents/insight";
import { llmReject } from "@/lib/llmReject";
import { bankFor, generateQuestions, grade, pickQuestions, publicQuestions, rng } from "@/lib/quiz";
import { simStamp } from "@/lib/timeline";
import type { DocumentRow, Employee, QuizQuestion, Task } from "@/lib/types";
import { passMarkPct, quizPassed, VERIFY } from "@/lib/verification";
import { ActionError, afterTaskChange, eventRow, load, TASK_CONFLICT } from "./actions";
import { getLlm } from "./llm";
import { getStore, StoreConflict, type Store } from "./store";

export const OVERVIEW_DOC = "doc_business";
export const OVERVIEW_KEY = "functional_overview";

interface SummaryRow {
  id: string;
  doc_id: string;
  version: number;
  summary: string;
  source: "llm" | "rules";
  model: string | null;
  review: string | null;
  created_at: string;
}

const soft = async <T,>(p: Promise<T>, fallback: T): Promise<T> => {
  try {
    return await p;
  } catch {
    return fallback;
  }
};
const keyOf = (d: DocumentRow) => `${d.id}@v${d.version ?? 1}`;

/** The rules summary: the document's own points, label + first sentence. */
export function rulesSummary(doc: Pick<DocumentRow, "body">): string {
  return doc.body
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .map((l) => l.replace(/^- /, "").replace(/\*\*/g, ""))
    .map((l) => {
      const [label, ...rest] = l.split(":");
      const text = rest.join(":").trim();
      return `${label}: ${text.split(/(?<=\.)\s/)[0]}`;
    })
    .join("\n");
}

const nums = (s: string) => new Set((s.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, "")));
/** Code check on an AI summary: length, no links, every number from the document. */
export function checkSummary(text: string, doc: Pick<DocumentRow, "body">): { ok: boolean; reason?: string } {
  const t = text.trim();
  if (t.length < 120) return { ok: false, reason: "Too short" };
  if (t.length > 1600) return { ok: false, reason: "Too long for 2 minutes" };
  if (/https?:\/\/|www\./i.test(t)) return { ok: false, reason: "Contains a link" };
  const allowed = nums(doc.body);
  const bad = [...nums(t)].find((n) => !allowed.has(n));
  if (bad) return { ok: false, reason: `Number ${bad} isn't in the document` };
  return { ok: true };
}

const SUMMARY_PROMPT = "Summarise the document for a new joiner in a 2-minute read (150–220 words): plain sentences, '- ' bullets allowed, no headings, no links. Use only facts from the document; keep every number exactly as written; never add a number, name or claim.";
const REVIEW_PROMPT = 'You check a summary against its source document. Reply with JSON only: {"verdict": "pass" | "fail", "reason": "..."}. Fail if the summary states anything the document does not support.';
const Q_REVIEW_PROMPT = 'You check knowledge-check questions against their source document. Reply with JSON only: {"unsupported": ["<question id>", ...]} listing every question whose correct answer the document does not clearly support (empty list if all are fine).';

async function overviewDoc(store: Store): Promise<DocumentRow> {
  const doc = (await store.all<DocumentRow>("documents")).find((d) => d.id === OVERVIEW_DOC && d.approved !== false);
  if (!doc) throw new ActionError("The business overview document isn't available", 404);
  return doc;
}

/** The summary: saved, or written now (AI + checks, else rules) and saved. */
export async function overviewSummary(store: Store, llm: LlmProvider = getLlm("summaries"), reviewer: LlmProvider = getLlm("review")): Promise<SummaryRow> {
  const doc = await overviewDoc(store);
  const saved = await soft(store.get<SummaryRow>("doc_summaries", keyOf(doc)), null);
  if (saved) return saved;
  let row: SummaryRow = { id: keyOf(doc), doc_id: doc.id, version: doc.version ?? 1, summary: rulesSummary(doc), source: "rules", model: null, review: llm.available ? null : (llm.reason ?? "AI offline"), created_at: new Date().toISOString() };
  if (llm.available) {
    try {
      const res = await llm.chat(
        [
          { role: "system", content: SUMMARY_PROMPT },
          { role: "user", content: `DOCUMENT: ${doc.title}\n\n${doc.body}` },
        ],
        [],
        { maxTokens: 450, timeoutMs: 15_000 },
      );
      const text = (res.content ?? "").trim();
      const check = checkSummary(text, doc);
      if (!check.ok) {
        llmReject(res, check.reason!);
        row.review = `Rules summary: ${check.reason}`;
      } else {
        const verdict = await secondOpinion(reviewer, REVIEW_PROMPT, `DOCUMENT:\n${doc.body}\n\nSUMMARY:\n${text}`);
        if (verdict.ok) row = { ...row, summary: text, source: "llm", model: res.model ?? llm.model ?? null, review: verdict.note };
        else row.review = `Rules summary: the second model said ${verdict.note}`;
      }
    } catch (e) {
      row.review = (e as Error).message.slice(0, 160);
    }
  }
  await soft(store.upsert("doc_summaries", row as unknown as Record<string, unknown>), undefined);
  return row;
}

async function secondOpinion(reviewer: LlmProvider, system: string, user: string): Promise<{ ok: boolean; note: string; raw?: Record<string, unknown> | null }> {
  if (!reviewer.available) return { ok: true, note: "Second model unavailable: the code checks passed" };
  try {
    const res = await reviewer.chat(
      [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      [],
      { json: true, maxTokens: 200, timeoutMs: 12_000 },
    );
    const obj = parseJsonObject(res.content) as Record<string, unknown> | null;
    if (obj && "unsupported" in obj) return { ok: true, note: "Reviewed by a second model", raw: obj };
    if (obj?.verdict === "pass") return { ok: true, note: "Checked by a second model" };
    return { ok: false, note: String(obj?.reason ?? "it didn't pass").slice(0, 160) };
  } catch {
    return { ok: true, note: "Second model unavailable: the code checks passed" };
  }
}

/** The question pool: cached AI questions (grounded + reviewed), else generated now and saved, else the bank. */
export async function overviewQuestions(store: Store, llm: LlmProvider = getLlm("quizzes"), reviewer: LlmProvider = getLlm("review")): Promise<{ pool: QuizQuestion[]; source: "llm" | "bank" }> {
  const doc = await overviewDoc(store);
  const cached = await soft(store.get<{ id: string; questions: QuizQuestion[] }>("quiz_cache", keyOf(doc)), null);
  if (cached && cached.questions.length >= VERIFY.MIN_QUESTIONS) return { pool: cached.questions, source: "llm" };
  if (llm.available) {
    try {
      let qs = await generateQuestions(doc, llm);
      const review = await secondOpinion(reviewer, Q_REVIEW_PROMPT, `DOCUMENT:\n${doc.body}\n\nQUESTIONS:\n${JSON.stringify(qs.map((q) => ({ id: q.id, q: q.q, correct: q.options[q.answer] })))}`);
      const drop = new Set(Array.isArray(review.raw?.unsupported) ? (review.raw!.unsupported as unknown[]).map(String) : []);
      qs = qs.filter((q) => !drop.has(q.id));
      if (qs.length >= VERIFY.MIN_QUESTIONS) {
        await soft(store.upsert("quiz_cache", { id: keyOf(doc), doc_id: doc.id, version: doc.version ?? 1, questions: qs, model: llm.model }), undefined);
        return { pool: qs, source: "llm" };
      }
    } catch {
      /* the bank below */
    }
  }
  return { pool: bankFor([OVERVIEW_DOC]), source: "bank" };
}

const overviewTask = (tasks: Task[], joinerId: string) => tasks.find((t) => t.employee_id === joinerId && t.id.endsWith(`__${OVERVIEW_KEY}`));

/** The page: the document, its summary, and (for a joiner) their activity and whether they can take the check. */
export async function overviewView(input: { actorId: string; summarise?: boolean }, store: Store = getStore()) {
  const { byId, tasks } = await load(store);
  const me = byId.get(input.actorId);
  if (!me) throw new ActionError("Unknown person", 404);
  const doc = await overviewDoc(store);
  const saved = await soft(store.get<SummaryRow>("doc_summaries", keyOf(doc)), null);
  const summary = saved ?? (input.summarise ? await overviewSummary(store) : null);
  const task = me.role === "joiner" ? overviewTask(tasks, me.id) : undefined;
  return {
    doc: { id: doc.id, title: doc.title, body: doc.body, owner: doc.owner },
    summary: summary ? { text: summary.summary, source: summary.source, review: summary.review } : { text: rulesSummary(doc), source: "rules" as const, review: "Not summarised by the AI yet" },
    task: task ? { id: task.id, status: task.status, verified: !!task.verified_by, due: task.due_date } : null,
    canTake: !!task && task.status !== "completed" && task.status !== "not_needed",
    passMarkPct: passMarkPct("quiz"),
  };
}

export async function startOverviewCheck(input: { actorId: string }, store: Store = getStore(), llm?: LlmProvider) {
  const { byId, tasks, today } = await load(store);
  const me = byId.get(input.actorId);
  if (!me || me.role !== "joiner") throw new ActionError("Only the joiner takes their overview check", 403);
  const task = overviewTask(tasks, me.id);
  if (!task) throw new ActionError("You have no Functional Business Overview activity", 404);
  if (task.status === "completed") throw new ActionError("Already completed", 409);
  const { pool, source } = await overviewQuestions(store, llm ?? getLlm("quizzes"));
  const previous = (await store.all<{ task_id: string; questions: QuizQuestion[] }>("quiz_attempts")).filter((a) => a.task_id === task.id);
  const seen = new Set(previous.flatMap((a) => a.questions.map((q) => q.id)));
  const questions = pickQuestions(pool, VERIFY.QUIZ_QUESTIONS, seen, rng(Date.now() ^ previous.length)).map((q) => ({ ...q, kind: "recall" as const }));
  if (questions.length < VERIFY.MIN_QUESTIONS) throw new ActionError("Not enough questions yet — ask HR", 409);
  const row = { id: crypto.randomUUID(), task_id: task.id, employee_id: me.id, doc_ids: [OVERVIEW_DOC], questions, answers: null, score: null, total: questions.length, passed: false, acknowledged: false, source, duration_s: null, reflection: null, started_at: new Date().toISOString(), submitted_at: null, on_date: today, signals: null };
  await store.insert("quiz_attempts", [row as unknown as Record<string, unknown>]);
  return { attemptId: row.id, questions: publicQuestions(questions), passMarkPct: passMarkPct("quiz"), source };
}

export async function submitOverviewCheck(input: { actorId: string; attemptId: string; answers: (number | null)[]; source?: string }, store: Store = getStore()) {
  const { byId, tasks, stored, today } = await load(store);
  const me = byId.get(input.actorId);
  const attempt = (await store.all<{ id: string; task_id: string; employee_id: string; questions: QuizQuestion[]; total: number; started_at: string; submitted_at: string | null }>("quiz_attempts")).find((a) => a.id === input.attemptId);
  if (!me || !attempt) throw new ActionError("Unknown attempt", 404);
  if (attempt.employee_id !== me.id) throw new ActionError("Not your attempt", 403);
  if (attempt.submitted_at) throw new ActionError("Already submitted — start a new one", 409);
  const task = tasks.find((t) => t.id === attempt.task_id);
  if (!task || !task.id.endsWith(`__${OVERVIEW_KEY}`)) throw new ActionError("Unknown task", 404);
  if (input.answers.length !== attempt.total) throw new ActionError("One answer slot per question, please", 400);
  const documents = await store.all<DocumentRow>("documents");
  const { score, total, results } = grade(attempt.questions, input.answers, documents);
  const passed = task.status !== "completed" && quizPassed(score, total, "quiz");
  const now = new Date();
  const stamp = simStamp(today, now);
  const duration_s = Math.max(0, Math.round((now.getTime() - new Date(attempt.started_at).getTime()) / 1000));
  const event = eventRow({ actor: me.id, action: "quiz.attempted", entity: "task", entity_id: task.id, before: { status: task.status }, after: { title: task.title, check: "Business overview check", score, total, passed, employee_id: me.id, status: passed ? "completed" : task.status } , source: input.source }, today);
  try {
    await store.submitQuiz({
      attemptId: attempt.id,
      attemptPatch: { answers: input.answers, score, passed, acknowledged: false, duration_s, submitted_at: now.toISOString(), signals: { tab_switches: 0, pastes: 0 } },
      task: passed ? { id: task.id, expected: stored.get(task.id)!.status, patch: { status: "completed", completed_at: stamp, verified_by: "quiz", verified_at: stamp, updated_by: me.id } } : null,
      event,
    });
  } catch (e) {
    if (e instanceof StoreConflict) throw new ActionError(TASK_CONFLICT, 409, true);
    throw e;
  }
  await afterTaskChange(store, today);
  return { score, total, passed, passMarkPct: passMarkPct("quiz"), results, taskId: task.id };
}

export type OverviewView = Awaited<ReturnType<typeof overviewView>>;
export type { Employee };

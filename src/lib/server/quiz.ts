// Evidence-based completion on the server: opening material, knowledge checks and reflections.
// The correct answers are stored with the attempt and never sent to the browser before it's submitted.
import "server-only";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { bankFor, generateQuestions, grade, pickQuestions, publicQuestions, rng } from "@/lib/quiz";
import { attemptSet, pickSet, SCENARIO, scenarioQuestion, usableSets } from "@/lib/scenarios";
import { simStamp } from "@/lib/timeline";
import { isManagerOf } from "@/lib/permissions";
import { llmPrompts, talkCacheKey, templatePrompts } from "@/lib/talk";
import type { DocumentRow, IntegritySignals, QuizQuestion, Task, TemplateActivity } from "@/lib/types";
import { checkName, gateHint, isQuiz, materialDocs, passMarkPct, questionCount, quizPassed, readingGate, VERIFY } from "@/lib/verification";
import { ActionError, afterTaskChange, eventRow, load, logEvent, TASK_CONFLICT } from "./actions";
import { recordCacheHit } from "./audit";
import { approvedScenarios } from "./scenarios";
import { getLlm } from "./llm";
import { getStore, StoreConflict, type Store } from "./store";

interface AttemptRow {
  id: string;
  task_id: string;
  employee_id: string;
  doc_ids: string[];
  questions: QuizQuestion[];
  answers: (number | null)[] | null;
  score: number | null;
  total: number;
  passed: boolean;
  acknowledged: boolean;
  source: "llm" | "bank";
  duration_s: number | null;
  reflection: string | null;
  started_at: string;
  submitted_at: string | null;
  on_date: string;
  signals: IntegritySignals | null;
}

async function context(store: Store) {
  const [base, activities, documents] = await Promise.all([load(store), store.all<TemplateActivity>("template_activities"), store.all<DocumentRow>("documents")]);
  const approved = documents.filter((d) => d.approved !== false);
  return { ...base, activities, documents: approved, approvedIds: new Set(approved.map((d) => d.id)) };
}

/**
 * The joiner opened a document (or closed it after `seconds`). Every open task of theirs that links it records the
 * open and the reading time; a knowledge-check task moves from Not started to In progress on its own.
 */
export async function openMaterial(input: { actorId: string; docId: string; seconds?: number; reachedEnd?: boolean; source?: string }, store: Store = getStore()) {
  const { byId, tasks, activities, documents, today } = await context(store);
  const actor = byId.get(input.actorId);
  if (!actor) throw new ActionError("Unknown person", 404);
  const doc = documents.find((d) => d.id === input.docId);
  if (!doc) throw new ActionError("Unknown document", 404);
  if (actor.role !== "joiner") return { updated: 0 }; // only the joiner's own reading counts as evidence

  const linked = tasks.filter((t) => t.employee_id === actor.id && t.status !== "completed" && materialDocs(t, activities).includes(doc.id));
  const seconds = Math.max(0, Math.min(3600, Math.round(input.seconds ?? 0)));
  for (const t of linked) {
    const first = !(t.opened_docs ?? []).includes(doc.id);
    const startNow = first && isQuiz(t.verify) && t.status === "not_started";
    const prev = t.read_progress?.[doc.id] ?? { s: 0, end: false };
    const reachedEnd = !!input.reachedEnd && !prev.end;
    if (!first && !seconds && !reachedEnd) continue;
    await store.update("tasks", t.id, {
      opened_docs: first ? [...(t.opened_docs ?? []), doc.id] : t.opened_docs ?? [],
      opened_at: t.opened_at ?? simStamp(today),
      time_spent_s: (t.time_spent_s ?? 0) + seconds,
      read_progress: { ...(t.read_progress ?? {}), [doc.id]: { s: prev.s + seconds, end: prev.end || !!input.reachedEnd } },
      ...(startNow ? { status: "in_progress", updated_by: actor.id } : {}),
    });
    if (first) {
      await logEvent(store, {
        actor: actor.id,
        action: "task.material_opened",
        entity: "task",
        entity_id: t.id,
        before: { status: t.status },
        after: { title: t.title, doc_title: doc.title, employee_id: actor.id, status: startNow ? "in_progress" : t.status },
        source: input.source,
      });
    }
  }
  return { updated: linked.length };
}

/** The LLM pool for one document version (cached), or null when the LLM is off or its questions don't validate. */
async function llmPool(doc: DocumentRow, llm: LlmProvider, store: Store): Promise<QuizQuestion[] | null> {
  const key = `${doc.id}@v${doc.version ?? 1}`;
  const cached = (await store.all<{ id: string; questions: QuizQuestion[] }>("quiz_cache")).find((c) => c.id === key);
  if (cached && cached.questions.length >= VERIFY.MIN_QUESTIONS) {
    recordCacheHit("quiz_gen", `${cached.questions.length} cached questions for ${doc.title}`, store);
    return cached.questions;
  }
  if (!llm.available) return null;
  try {
    const qs = await generateQuestions(doc, llm);
    if (qs.length < VERIFY.MIN_QUESTIONS) return null;
    await store.insert("quiz_cache", [{ id: key, doc_id: doc.id, version: doc.version ?? 1, questions: qs, model: llm.model }]).catch(() => undefined); // a parallel attempt may have cached it first
    return qs;
  } catch {
    return null;
  }
}

export interface WarmResult {
  doc_id: string;
  title: string;
  status: "cached" | "generated" | "failed";
  questions: number;
  tries: number;
  error?: string;
}

/**
 * Generate and cache the LLM question pool for every approved document a knowledge-check activity links, ONE AT A
 * TIME (free-tier rate limits), retrying with exponential backoff on 429s, timeouts and replies that don't validate.
 * Already-cached versions are skipped. `npm run quiz:warm`.
 */
export async function warmQuizCache(
  store: Store = getStore(),
  llm: LlmProvider = getLlm("quizzes"),
  opts: { maxTries?: number; baseDelayMs?: number; sleep?: (ms: number) => Promise<void>; log?: (line: string) => void } = {},
): Promise<WarmResult[]> {
  const { maxTries = 5, baseDelayMs = 5000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => undefined } = opts;
  const [activities, documents, cache] = await Promise.all([
    store.all<TemplateActivity>("template_activities"),
    store.all<DocumentRow>("documents"),
    store.all<{ id: string; questions: QuizQuestion[] }>("quiz_cache"),
  ]);
  const approved = new Set(documents.filter((d) => d.approved !== false).map((d) => d.id));
  const ids = [...new Set(activities.filter((a) => isQuiz(a.verify ?? "none")).flatMap((a) => materialDocs({ activity_id: a.id }, activities, approved)))].sort();
  const out: WarmResult[] = [];
  for (const id of ids) {
    const doc = documents.find((d) => d.id === id)!;
    const key = `${doc.id}@v${doc.version ?? 1}`;
    const existing = cache.find((c) => c.id === key);
    if (existing && existing.questions.length >= VERIFY.MIN_QUESTIONS) {
      out.push({ doc_id: id, title: doc.title, status: "cached", questions: existing.questions.length, tries: 0 });
      log(`${doc.title}: already cached (${existing.questions.length} questions)`);
      continue;
    }
    let result: WarmResult = { doc_id: id, title: doc.title, status: "failed", questions: 0, tries: 0, error: llm.available ? undefined : llm.reason ?? "AI offline" };
    for (let attempt = 1; llm.available && attempt <= maxTries; attempt++) {
      result.tries = attempt;
      try {
        const qs = await generateQuestions(doc, llm);
        if (qs.length < VERIFY.MIN_QUESTIONS) throw new Error(`only ${qs.length} questions passed validation`);
        const row = { id: key, doc_id: doc.id, version: doc.version ?? 1, questions: qs, model: llm.model };
        if (existing) await store.update("quiz_cache", key, row);
        else await store.insert("quiz_cache", [row]);
        result = { doc_id: id, title: doc.title, status: "generated", questions: qs.length, tries: attempt };
        log(`${doc.title}: generated ${qs.length} questions (try ${attempt})`);
        break;
      } catch (e) {
        const { status, retryAfter } = e as { status?: number; retryAfter?: number };
        result.error = (e as Error).message;
        if (status && status < 500 && status !== 429) break; // not worth retrying (bad key, bad request)
        if (attempt < maxTries) {
          const wait = Math.max(retryAfter ? retryAfter * 1000 : 0, baseDelayMs * 2 ** (attempt - 1));
          log(`${doc.title}: ${result.error} — retrying in ${Math.round(wait / 1000)} s`);
          await sleep(wait);
        }
      }
    }
    if (result.status === "failed") log(`${doc.title}: no AI questions (${result.error}) — the pre-written bank will be used`);
    out.push(result);
  }
  return out;
}

/** Start a knowledge check: unlocked once all linked material is opened. Fresh questions on every attempt. */
export async function startQuiz(input: { actorId: string; taskId: string }, store: Store = getStore(), llm: LlmProvider = getLlm("quizzes")) {
  const { byId, tasks, activities, documents, approvedIds, today } = await context(store);
  const actor = byId.get(input.actorId);
  const task = tasks.find((t) => t.id === input.taskId);
  if (!actor || !task) throw new ActionError("Unknown task", 404);
  if (task.employee_id !== actor.id) throw new ActionError("Only the joiner takes their own knowledge check", 403);
  if (!isQuiz(task.verify)) throw new ActionError("This activity has no knowledge check", 400);
  if (task.status === "completed") throw new ActionError("Already completed", 409);
  const docIds = materialDocs(task, activities, approvedIds);
  if (!docIds.length) throw new ActionError("No approved document is linked to this activity", 409);
  const docs = docIds.map((id) => documents.find((d) => d.id === id)!);
  const gate = readingGate(task, docs);
  if (!gate.ready) {
    throw new ActionError(`Finish reading first — ${gate.docs.filter((d) => !d.done).map((d) => `${d.title}: ${gateHint(d)}`).join("; ")}`, 409);
  }

  const pools = await Promise.all(docs.map((d) => llmPool(d, llm, store)));
  const fromLlm = pools.every((p) => p !== null);
  const pool = fromLlm ? pools.flat() as QuizQuestion[] : bankFor(docIds);

  const previous = (await store.all<AttemptRow>("quiz_attempts")).filter((a) => a.task_id === task.id);
  const seen = new Set(previous.flatMap((a) => a.questions.map((q) => q.id)));
  const r = rng(Date.now() ^ previous.length);
  // Scenarios: two HR-approved ones from ONE set of the bank (never written live). After a failed attempt the next set
  // in turn is used, so a retry isn't memorising; abandoned (unsubmitted) attempts don't move the rotation.
  const bank = await approvedScenarios(docIds, store);
  const last = previous.filter((a) => a.submitted_at).sort((a, b) => String(b.submitted_at).localeCompare(String(a.submitted_at)))[0];
  const set = pickSet(usableSets(bank, docIds), last ? { set: attemptSet(last.questions), passed: last.passed } : null, `${actor.id}|${task.id}`);
  const scenarios = set
    ? shuffled(bank.filter((s) => s.doc_id === set.doc_id && s.set_no === set.set_no), r)
        .slice(0, SCENARIO.PER_ATTEMPT)
        .map((s) => scenarioQuestion(s, shuffled([0, 1, 2, 3], r)))
    : [];
  // Recall questions come in random order from the pool; options are shuffled too (the answer index follows its option).
  // Fewer than 2 approved scenarios in every set → all recall (5 questions), no error.
  const recall = pickQuestions(pool, scenarios.length ? VERIFY.RECALL_WITH_SCENARIOS : questionCount(task.verify), seen, r).map((q) => shuffleOptions(q, r));
  if (recall.length < VERIFY.MIN_QUESTIONS) throw new ActionError("Not enough questions for this document yet — ask HR", 409);
  const questions = [...recall.map((q) => ({ ...q, kind: "recall" as const })), ...scenarios];

  const row: AttemptRow = {
    id: crypto.randomUUID(),
    task_id: task.id,
    employee_id: actor.id,
    doc_ids: docIds,
    questions,
    answers: null,
    score: null,
    total: questions.length,
    passed: false,
    acknowledged: false,
    source: fromLlm ? "llm" : "bank",
    duration_s: null,
    reflection: null,
    started_at: new Date().toISOString(),
    submitted_at: null,
    on_date: today,
    signals: null,
  };
  await store.insert("quiz_attempts", [row as unknown as Record<string, unknown>]);
  return {
    attemptId: row.id,
    check: checkName(task.title),
    questions: publicQuestions(questions),
    passMarkPct: passMarkPct(task.verify),
    needsAck: task.verify === "quiz_ack",
    source: row.source,
    attemptNo: previous.filter((a) => a.submitted_at).length + 1,
    timeLimitS: VERIFY.QUIZ_TIME_S,
  };
}

function shuffled<T>(xs: T[], r: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function shuffleOptions(q: QuizQuestion, r: () => number): QuizQuestion {
  const order = q.options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return { ...q, options: order.map((i) => q.options[i]), answer: order.indexOf(q.answer) };
}

/** Grade an attempt (rules). A pass completes the task as Verified; a fail shows every explanation. */
export async function submitQuiz(
  input: { actorId: string; attemptId: string; answers: (number | null)[]; acknowledged?: boolean; tabSwitches?: number; source?: string },
  store: Store = getStore(),
) {
  const { byId, tasks, stored, documents, today } = await context(store);
  const actor = byId.get(input.actorId);
  const attempt = (await store.all<AttemptRow>("quiz_attempts")).find((a) => a.id === input.attemptId);
  if (!actor || !attempt) throw new ActionError("Unknown attempt", 404);
  if (attempt.employee_id !== actor.id) throw new ActionError("Not your attempt", 403);
  if (attempt.submitted_at) throw new ActionError("This attempt was already submitted — start a new one", 409);
  const task = tasks.find((t) => t.id === attempt.task_id);
  if (!task) throw new ActionError("Unknown task", 404);
  // Unanswered questions (null) are allowed: the timer auto-submits what was answered, and they count as wrong.
  if (input.answers.length !== attempt.total) throw new ActionError("One answer slot per question, please", 400);

  const { score, total, results } = grade(attempt.questions, input.answers, documents);
  const acknowledged = !!input.acknowledged;
  const passed = task.status !== "completed" && quizPassed(score, total, task.verify, acknowledged);
  const now = new Date();
  const duration_s = Math.max(0, Math.round((now.getTime() - new Date(attempt.started_at).getTime()) / 1000));
  // Integrity signals: recorded for managers / HR, never used to block or to score.
  const signals: IntegritySignals = { tab_switches: Math.max(0, Math.min(99, Math.round(input.tabSwitches ?? 0))), pastes: 0, ...(duration_s > VERIFY.QUIZ_TIME_S + VERIFY.QUIZ_GRACE_S ? { over_time: true } : {}) };
  const attemptPatch = { answers: input.answers, score, passed, acknowledged, duration_s, submitted_at: now.toISOString(), signals };
  let taskPatch: Record<string, unknown> | null = null;
  if (passed) {
    const stamp = simStamp(today, now);
    // Template 1:1 prompts right away; upgradeTalkPrompts may replace them with LLM ones after the response.
    const docs = attempt.doc_ids.map((id) => documents.find((d) => d.id === id)).filter((d): d is DocumentRow => !!d);
    taskPatch = { status: "completed", completed_at: stamp, verified_by: "quiz", verified_at: stamp, updated_by: actor.id, talk_prompts: templatePrompts(docs), talk_source: "template", discussed_by: null, discussed_at: null };
  }
  const event = eventRow(
    {
      actor: actor.id,
      action: "quiz.attempted",
      entity: "task",
      entity_id: task.id,
      before: { status: task.status },
      after: { title: task.title, check: checkName(task.title), score, total, passed, acknowledged, duration_s, employee_id: actor.id, source: attempt.source, status: passed ? "completed" : task.status, signals },
      source: input.source,
    },
    today,
  );
  // One transaction: the attempt (only if not submitted yet), the task on a pass (only if its status is still what we
  // read — the stored row, not the time-travel view) and the event. Otherwise nothing is written (409).
  try {
    await store.submitQuiz({ attemptId: attempt.id, attemptPatch, task: taskPatch ? { id: task.id, expected: stored.get(task.id)!.status, patch: taskPatch } : null, event });
  } catch (e) {
    if (e instanceof StoreConflict) throw new ActionError(/attempt/.test(e.message) ? "This attempt was already submitted — start a new one" : TASK_CONFLICT, 409, true);
    throw e;
  }
  await afterTaskChange(store, today);
  const scoreOk = quizPassed(score, total, task.verify, true);
  return {
    score,
    total,
    passed,
    passMarkPct: passMarkPct(task.verify),
    missingAck: task.verify === "quiz_ack" && scoreOk && !acknowledged,
    durationS: duration_s,
    fast: passed && duration_s < VERIFY.FAST_PASS_SECONDS,
    results,
    taskId: task.id,
  };
}

/**
 * After a pass: replace the template 1:1 prompts with LLM ones (cached per document version). Runs after the
 * response (next/server `after`), so a slow or rate-limited LLM never delays the result screen.
 */
export async function upgradeTalkPrompts(taskId: string, store: Store = getStore(), llm: LlmProvider = getLlm("quizzes")) {
  const [tasks, activities, documents, cache] = await Promise.all([
    store.all<Task>("tasks"),
    store.all<TemplateActivity>("template_activities"),
    store.all<DocumentRow>("documents"),
    store.all<{ id: string; questions: unknown }>("quiz_cache"),
  ]);
  const task = tasks.find((t) => t.id === taskId);
  if (!task || task.status !== "completed" || task.talk_source === "llm") return { upgraded: false };
  const approved = new Set(documents.filter((d) => d.approved !== false).map((d) => d.id));
  const docs = materialDocs(task, activities, approved).map((id) => documents.find((d) => d.id === id)!);
  const per: string[][] = [];
  for (const doc of docs) {
    const hit = cache.find((c) => c.id === talkCacheKey(doc));
    if (hit && Array.isArray(hit.questions)) {
      recordCacheHit("quiz_gen", hit.questions, store);
      per.push(hit.questions as string[]);
      continue;
    }
    if (!llm.available) return { upgraded: false };
    try {
      const qs = await llmPrompts(doc, llm);
      await store.insert("quiz_cache", [{ id: talkCacheKey(doc), doc_id: doc.id, version: doc.version ?? 1, questions: qs, model: llm.model }]).catch(() => undefined);
      per.push(qs);
    } catch {
      return { upgraded: false }; // templates stay
    }
  }
  const prompts: string[] = [];
  for (let i = 0; prompts.length < 3 && i < 3; i++) for (const p of per) if (prompts.length < 3 && p[i]) prompts.push(p[i]);
  if (prompts.length < 3) return { upgraded: false };
  await store.update("tasks", task.id, { talk_prompts: prompts, talk_source: "llm" });
  return { upgraded: true };
}

/** The manager ticks "Discussed" on the 1:1 prompts: an extra verification signal (never needed to complete). */
export async function markDiscussed(input: { actorId: string; taskId: string; discussed: boolean; source?: string }, store: Store = getStore()) {
  const { byId, tasks, today } = await context(store);
  const actor = byId.get(input.actorId);
  const task = tasks.find((t) => t.id === input.taskId);
  if (!actor || !task) throw new ActionError("Unknown task", 404);
  const joiner = byId.get(task.employee_id);
  if (!joiner || !isManagerOf(actor, joiner)) throw new ActionError("Only the joiner's manager can tick this", 403);
  if (!task.talk_prompts?.length) throw new ActionError("No 1:1 prompts for this task yet", 409);
  await store.update("tasks", task.id, input.discussed ? { discussed_by: actor.id, discussed_at: simStamp(today) } : { discussed_by: null, discussed_at: null });
  await logEvent(store, {
    actor: actor.id,
    action: input.discussed ? "task.discussed" : "task.discussed_undone",
    entity: "task",
    entity_id: task.id,
    after: { title: task.title, employee_id: joiner.id },
    source: input.source,
  });
  return { ok: true };
}

/** Optional one-line reflection after a check. Read by the Insight agent; never part of pass/fail. */
export async function addReflection(input: { actorId: string; attemptId: string; text: string; pastes?: number; source?: string }, store: Store = getStore()) {
  const attempt = (await store.all<AttemptRow>("quiz_attempts")).find((a) => a.id === input.attemptId);
  if (!attempt) throw new ActionError("Unknown attempt", 404);
  if (attempt.employee_id !== input.actorId) throw new ActionError("Not your attempt", 403);
  if (!attempt.submitted_at) throw new ActionError("Submit the check first", 409);
  const text = input.text.trim().slice(0, 200);
  const signals: IntegritySignals = { tab_switches: attempt.signals?.tab_switches ?? 0, ...attempt.signals, pastes: (attempt.signals?.pastes ?? 0) + Math.max(0, Math.min(99, Math.round(input.pastes ?? 0))) };
  await store.update("quiz_attempts", attempt.id, { reflection: text || null, signals });
  await logEvent(store, { actor: input.actorId, action: "quiz.reflection_added", entity: "task", entity_id: attempt.task_id, after: { employee_id: input.actorId }, source: input.source });
  return { ok: true };
}

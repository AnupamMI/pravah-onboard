// Scenario bank on the server: fill it once with the AI (npm run scenario:warm), let HR review it (/hr/ai), and pick
// approved scenarios for an attempt. A quiz never calls the AI — it only reads approved rows from the bank.
import "server-only";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { parseJsonObject } from "@/lib/agents/insight";
import { llmReject } from "@/lib/llmReject";
import { gaps, moduleCounts, parseReview, piiRiskInCorrect, reviewPrompt, salvageScenarios, SCENARIO, scenarioId, scenarioProblems, scenarioPrompt, showable, validateScenarioReply, type ScenarioRow } from "@/lib/scenarios";
import type { DocumentRow, Employee, TemplateActivity } from "@/lib/types";
import { isQuiz, materialDocs } from "@/lib/verification";
import { seedApproved, SEED_APPROVER } from "@/data/scenarioSeed";
import { ActionError, logEvent } from "./actions";
import { getStore, type Store } from "./store";
import { withAudit } from "./audit";
import { getLlm, liveModel } from "./llm";

/** The modules (documents) that have a knowledge check: every approved document a quiz activity links. */
export async function quizModules(store: Store): Promise<DocumentRow[]> {
  const [activities, documents] = await Promise.all([store.all<TemplateActivity>("template_activities"), store.all<DocumentRow>("documents")]);
  const approved = new Set(documents.filter((d) => d.approved !== false).map((d) => d.id));
  const ids = [...new Set(activities.filter((a) => isQuiz(a.verify ?? "none")).flatMap((a) => materialDocs({ activity_id: a.id }, activities, approved)))].sort();
  return ids.map((id) => documents.find((d) => d.id === id)!);
}

export interface ScenarioWarmResult {
  doc_id: string;
  title: string;
  added: number;
  calls: number;
  missing: number;
  errors: string[];
}

/**
 * Fill the gaps in the bank, one set (one AI call) at a time: every module gets SETS_PER_MODULE sets of PER_SET.
 * Each reply is validated (scenarios.ts); invalid ones are asked for again up to MAX_RETRIES times; the valid ones are
 * stored as DRAFT. Rate limits (429) and timeouts back off and retry. Idempotent: full sets are skipped.
 */
export async function warmScenarioBank(
  store: Store,
  llm: LlmProvider,
  opts: { maxTries?: number; baseDelayMs?: number; sleep?: (ms: number) => Promise<void>; log?: (line: string) => void; now?: () => string; maxSets?: number } = {},
): Promise<ScenarioWarmResult[]> {
  const { maxTries = 5, baseDelayMs = 5000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => undefined, now = () => new Date().toISOString() } = opts;
  const out: ScenarioWarmResult[] = [];
  // A long wait means a daily limit (e.g. requests per day): stop here and leave the gaps for the next run, rather
  // than waiting — and rather than using up what the live app needs.
  let stopped = false;
  for (const doc of await quizModules(store)) {
    const res: ScenarioWarmResult = { doc_id: doc.id, title: doc.title, added: 0, calls: 0, missing: 0, errors: [] };
    const bank = (await store.all<ScenarioRow>("scenario_bank")).filter((s) => s.doc_id === doc.id);
    for (const gap of gaps(bank, doc.id, opts.maxSets)) {
      let need = gap.missing;
      if (stopped) {
        res.missing += need;
        continue;
      }
      const taken = new Set(bank.map((s) => s.id));
      // 1 call + up to MAX_RETRIES re-asks for what didn't validate; 429s / timeouts back off without using those.
      for (let round = 0; need > 0 && round <= SCENARIO.MAX_RETRIES && llm.available; round++) {
        let reply: Awaited<ReturnType<LlmProvider["chat"]>> | null = null;
        for (let t = 1; t <= maxTries && !reply; t++) {
          try {
            res.calls++;
            // Ask for 2 more than needed: some don't pass the checks, the first valid ones are kept.
            reply = await llm.chat(scenarioPrompt(doc, Math.min(need + 2, 6), bank.map((s) => s.situation)), [], { json: true, maxTokens: 4500, timeoutMs: 45_000 });
          } catch (e) {
            const { status, retryAfter, budget } = e as { status?: number; retryAfter?: number; budget?: boolean };
            res.errors.push((e as Error).message);
            if (budget || (status && status < 500 && status !== 429)) break;
            if (status === 429 && (retryAfter ?? 0) > 120) {
              stopped = true;
              log(`${doc.title} set ${gap.set_no}: the provider's limit resets in ${Math.round((retryAfter ?? 0) / 60)} min — stopping; re-run later to fill the gaps`);
              break;
            }
            if (t < maxTries) {
              const wait = Math.max(retryAfter ? retryAfter * 1000 : 0, baseDelayMs * 2 ** (t - 1));
              log(`${doc.title} set ${gap.set_no}: ${(e as Error).message} — retrying in ${Math.round(wait / 1000)} s`);
              await sleep(wait);
            }
          }
        }
        if (!reply) break;
        const { valid, problems } = validateScenarioReply(parseJsonObject(reply.content) ?? salvageScenarios(reply.content ?? ""), doc, gap.set_no, llm.model, now());
        const keep = valid.slice(0, need);
        if (!keep.length) llmReject(reply, `${need - keep.length} scenario(s) failed the checks: ${[...new Set(problems)].slice(0, 3).join("; ")}`);
        const rows: ScenarioRow[] = [];
        for (const v of keep) {
          let n = 1;
          while (taken.has(scenarioId(doc.id, gap.set_no, n))) n++;
          const id = scenarioId(doc.id, gap.set_no, n);
          taken.add(id);
          rows.push({ ...v, id });
        }
        if (rows.length) {
          await store.insert("scenario_bank", rows as unknown as Record<string, unknown>[]);
          bank.push(...rows);
          res.added += rows.length;
        }
        need -= rows.length;
        log(`${doc.title} set ${gap.set_no}: +${rows.length}${problems.length ? ` (rejected: ${[...new Set(problems)].slice(0, 2).join("; ")})` : ""}`);
      }
      res.missing += need;
    }
    out.push(res);
  }
  return out;
}

/**
 * AI reviewer pass: a second model call per scenario checks that it is logical, that exactly one option is clearly
 * correct and follows the document, that the correct option shares no PII with outsiders / uses no personal accounts,
 * and that no other option is also defensible. A rules guard catches the PII case without a call. A FAIL sends a
 * seed-approved scenario back to draft (never shown to joiners) with the reason HR sees; a person's own approval is
 * kept, with the reason shown next to it. Idempotent: only unreviewed rows (all with `force`). Stops on a daily limit.
 */
export async function reviewScenarioBank(
  store: Store,
  llm: LlmProvider,
  opts: { force?: boolean; /** Wait out a long provider limit up to this long (ms) instead of stopping. */ maxWaitMs?: number; maxTries?: number; baseDelayMs?: number; sleep?: (ms: number) => Promise<void>; log?: (line: string) => void; now?: () => string } = {},
): Promise<{ reviewed: number; passed: number; failed: { id: string; reason: string }[]; pending: number; calls: number }> {
  const { maxTries = 5, baseDelayMs = 5000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => undefined, now = () => new Date().toISOString() } = opts;
  const docs = new Map((await quizModules(store)).map((d) => [d.id, d]));
  const rows = (await store.all<ScenarioRow>("scenario_bank")).filter((s) => docs.has(s.doc_id) && s.status !== "rejected" && (opts.force || !s.ai_review)).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  const out = { reviewed: 0, passed: 0, failed: [] as { id: string; reason: string }[], pending: 0, calls: 0 };
  let stopped = false;
  let waits = 0; // bounded: at most 6 long waits per run
  for (const s of rows) {
    // The rules guard needs no model call: it runs even when the provider's limit is reached.
    let verdict: { verdict: "pass" | "fail"; reason: string } | null = piiRiskInCorrect(s) ? { verdict: "fail", reason: piiRiskInCorrect(s)! } : null;
    if (!verdict && (stopped || !llm.available)) {
      out.pending++;
      continue;
    }
    for (let t = 1; t <= maxTries && !verdict; t++) {
      try {
        out.calls++;
        const reply = await llm.chat(reviewPrompt(docs.get(s.doc_id)!, s), [], { json: true, maxTokens: 700, timeoutMs: 30_000 });
        verdict = parseReview(parseJsonObject(reply.content));
        if (!verdict) llmReject(reply, "Review reply didn't match the expected JSON");
      } catch (e) {
        const { status, retryAfter, budget } = e as { status?: number; retryAfter?: number; budget?: boolean };
        if (budget || (status && status < 500 && status !== 429)) break;
        if (status === 429 && (retryAfter ?? 0) > 120 && (retryAfter ?? 0) * 1000 <= (opts.maxWaitMs ?? 0) && waits++ < 6) {
          log(`review: the provider's limit resets in ${Math.round((retryAfter ?? 0) / 60)} min — waiting (${(e as Error).message.slice(0, 120)})`);
          await sleep((retryAfter ?? 0) * 1000 + 2000);
          t--; // a wait isn't a failed try
          continue;
        }
        if (status === 429 && (retryAfter ?? 0) > 120) {
          stopped = true;
          log(`review: the provider's limit resets in ${Math.round((retryAfter ?? 0) / 60)} min — stopping; re-run later to review the rest`);
          break;
        }
        if (t < maxTries) await sleep(Math.max(retryAfter ? retryAfter * 1000 : 0, baseDelayMs * 2 ** (t - 1)));
      }
    }
    if (!verdict) {
      out.pending++;
      continue;
    }
    const at = now();
    const base = { ai_review: verdict.verdict, ai_review_reason: verdict.reason, ai_reviewed_at: at, ai_review_model: verdict.reason.startsWith("rules:") ? "rules" : llm.model };
    const backToDraft = verdict.verdict === "fail" && s.review_source !== "person";
    await store.update("scenario_bank", s.id, { ...base, ...(backToDraft ? { status: "draft", review_source: null, reviewed_by: null, reviewed_at: null } : {}) });
    out.reviewed++;
    if (verdict.verdict === "pass") out.passed++;
    else out.failed.push({ id: s.id, reason: verdict.reason });
    log(`${s.id}: ${verdict.verdict}${verdict.verdict === "fail" ? ` — ${verdict.reason}` : ""}`);
  }
  return out;
}

/** Demo setup: drafts nobody has reviewed yet are marked approved by HR (Meera) — recorded as a SEED approval.
 *  Only drafts the AI reviewer PASSED: a failed or unreviewed scenario stays a draft for HR. */
export async function seedApproveDrafts(store: Store, at: string = new Date().toISOString()): Promise<number> {
  const drafts = (await store.all<ScenarioRow>("scenario_bank")).filter((s) => s.status === "draft" && !s.reviewed_at && s.ai_review === "pass");
  for (const s of drafts) {
    const { status, review_source, reviewed_by, reviewed_at } = seedApproved(s, at);
    await store.update("scenario_bank", s.id, { status, review_source, reviewed_by, reviewed_at });
  }
  return drafts.length;
}

/** The approved scenarios of some modules (what an attempt may use). */
export async function approvedScenarios(docIds: string[], store: Store): Promise<ScenarioRow[]> {
  return (await store.all<ScenarioRow>("scenario_bank")).filter((s) => showable(s) && docIds.includes(s.doc_id));
}

async function hrOnly(actorId: string, store: Store): Promise<Employee> {
  const actor = await store.get<Employee>("employees", actorId);
  if (actor?.role !== "hr") throw new ActionError("Only HR can review the scenario bank", 403);
  return actor;
}

/** HR's view: every module with its counts and scenarios (answers included — HR is reviewing them). */
export async function scenarioBankForHr(actorId: string, store: Store = getStore()) {
  await hrOnly(actorId, store);
  const [modules, bank, people] = await Promise.all([quizModules(store), store.all<ScenarioRow>("scenario_bank"), store.all<Employee>("employees")]);
  const counts = moduleCounts(bank, modules.map((m) => m.id));
  const name = (id: string | null) => (id ? (people.find((p) => p.id === id)?.name ?? id) : null);
  return {
    modules: modules.map((m, i) => ({ doc_id: m.id, title: m.title, counts: counts[i] })),
    scenarios: bank
      .filter((s) => modules.some((m) => m.id === s.doc_id))
      .sort((a, b) => a.doc_id.localeCompare(b.doc_id) || a.set_no - b.set_no || a.id.localeCompare(b.id, undefined, { numeric: true }))
      .map((s) => ({ ...s, reviewed_by_name: name(s.reviewed_by), edited_by_name: name(s.edited_by) })),
  };
}

export interface ScenarioEdit {
  situation: string;
  question: string;
  options: { text: string; why: string }[];
  answer: number;
}

/** Approve, reject or edit one scenario (HR). An edit is checked by the same rules and marked "Edited by a person". */
export async function reviewScenario(input: { actorId: string; id: string; action: "approve" | "reject" | "edit"; edit?: ScenarioEdit; source?: string }, store: Store = getStore()) {
  const actor = await hrOnly(input.actorId, store);
  const row = await store.get<ScenarioRow>("scenario_bank", input.id);
  if (!row) throw new ActionError("Unknown scenario", 404);
  const at = new Date().toISOString();
  let patch: Partial<ScenarioRow>;
  if (input.action === "edit") {
    if (!input.edit) throw new ActionError("Nothing to save", 400);
    const doc = (await store.all<DocumentRow>("documents")).find((d) => d.id === row.doc_id);
    // People may write any name they like; every other rule still applies (one correct option, a reason each, no PII).
    const problems = doc ? scenarioProblems(input.edit, doc, { names: false }) : [];
    if (problems.length) throw new ActionError(`Not saved: ${problems.join("; ")}`, 400);
    patch = { situation: input.edit.situation.trim(), question: input.edit.question.trim(), options: input.edit.options.map((o) => ({ text: o.text.trim(), why: o.why.trim() })), answer: input.edit.answer, edited: true, edited_by: actor.id, edited_at: at };
    // An edit is a new text: the reviewer's earlier verdict no longer applies (HR approves it themselves).
    if (row.ai_review) patch = { ...patch, ai_review: null, ai_review_reason: null, ai_reviewed_at: null, ai_review_model: null };
  } else {
    patch = { status: input.action === "approve" ? "approved" : "rejected", review_source: "person", reviewed_by: actor.id, reviewed_at: at };
    // Only scenarios that passed the reviewer are served, so approving a failed one would do nothing: fix it first.
    if (input.action === "approve" && row.ai_review === "fail") throw new ActionError("This scenario failed the AI review — edit it to fix what's listed (it's then checked again by the next scenario:warm), or reject it", 409);
  }
  await store.update("scenario_bank", row.id, patch as Record<string, unknown>);
  await logEvent(store, { actor: actor.id, action: `scenario.${input.action === "edit" ? "edited" : input.action === "approve" ? "approved" : "rejected"}`, entity: "scenario", entity_id: row.id, before: { status: row.status }, after: { status: patch.status ?? row.status, doc_id: row.doc_id, set_no: row.set_no }, source: input.source });
  return { ok: true, id: row.id, ...patch };
}

export { SEED_APPROVER };

/**
 * The model that writes the scenario bank: a separate, smaller model (Groq: openai/gpt-oss-20b, or SCENARIO_MODEL),
 * so setup never spends the live app's main-model quota. Refused if it would be the live model itself. Tracked and
 * audited like every call: ai_calls records this model, feature "scenario_gen".
 */
export const SCENARIO_MODEL_DEFAULT = "openai/gpt-oss-20b";
export function scenarioLlm(): LlmProvider {
  const provider = (process.env.LLM_PROVIDER ?? "groq").trim().toLowerCase();
  const model = process.env.SCENARIO_MODEL?.trim() || (provider === "groq" ? SCENARIO_MODEL_DEFAULT : undefined);
  const llm = withAudit(getLlm("quizzes", "small", model), { feature: "scenario_gen" });
  if (llm.available && llm.model && llm.model === liveModel())
    return { name: llm.name, model: null, available: false, reason: `Refusing to write the scenario bank with the live model (${llm.model}) — set SCENARIO_MODEL to a smaller one`, chat: () => Promise.reject(new Error("live model")) };
  return llm;
}

// Week-4 CEO cohort questions (server). Joiners in the cohort (their "Week-4 Cohort" activity still open) send a
// question anonymously: only the text (names redacted), the session and the day are stored — no person, no event
// with their id. HR (for the CEO) sees themes with counts: AI-grouped if it passes checkThemes, else keyword grouping.
import "server-only";
import { CEO_SESSION, type CohortQuestion } from "@/data/cohortSeed";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { parseJsonObject } from "@/lib/agents/insight";
import { checkThemes, COHORT_SYSTEM_PROMPT, keywordThemes, redactNames, type Theme } from "@/lib/cohort";
import { llmReject } from "@/lib/llmReject";
import type { Employee, Task } from "@/lib/types";
import { ActionError, getToday } from "./actions";
import type { SavedBrief } from "./briefs";
import { getLlm } from "./llm";
import { getStore, type Store } from "./store";

const inCohort = (tasks: Task[], id: string) => tasks.some((t) => t.employee_id === id && t.id.endsWith("__cohort_ceo") && t.status !== "completed" && t.status !== "not_needed");
const questionsOf = async (store: Store) => (await store.all<CohortQuestion>("cohort_questions").catch(() => [] as CohortQuestion[])).filter((q) => q.session_id === CEO_SESSION.id);
const themesId = `cq_${CEO_SESSION.id}`;

export async function cohortView(input: { actorId: string }, store: Store = getStore()) {
  const [people, tasks, qs] = await Promise.all([store.all<Employee>("employees"), store.all<Task>("tasks"), questionsOf(store)]);
  const me = people.find((e) => e.id === input.actorId);
  if (!me) throw new ActionError("Unknown person", 404);
  if (me.role === "joiner") return { session: CEO_SESSION, canAsk: inCohort(tasks, me.id), total: qs.length, themes: null, source: null, reason: null };
  if (me.role !== "hr") throw new ActionError("The cohort's questions are for the CEO and HR", 403);
  const saved = (await store.get<SavedBrief>("ai_briefs", themesId).catch(() => null)) as (Omit<SavedBrief, "content"> & { content: { themes: Theme[]; total: number } }) | null;
  // A saved AI grouping is shown only while it still covers every question; else the keyword grouping (always current).
  if (saved && saved.content.total === qs.length) return { session: CEO_SESSION, canAsk: false, total: qs.length, themes: saved.content.themes, source: saved.source, reason: saved.reason };
  return { session: CEO_SESSION, canAsk: false, total: qs.length, themes: keywordThemes(qs), source: "rules" as const, reason: saved ? "New questions since the AI grouping: keyword grouping" : null };
}

export async function askCohort(input: { actorId: string; question: string }, store: Store = getStore()) {
  const [people, tasks, today] = await Promise.all([store.all<Employee>("employees"), store.all<Task>("tasks"), getToday(store)]);
  const me = people.find((e) => e.id === input.actorId);
  if (!me) throw new ActionError("Unknown person", 404);
  if (me.role !== "joiner" || !inCohort(tasks, me.id)) throw new ActionError("Questions are open to joiners in this cohort", 403);
  const text = redactNames(input.question.trim().replace(/\s+/g, " "), people);
  if (text.length < 5 || text.length > 300) throw new ActionError("Write 5–300 characters", 400);
  // No person, no event: the question can't be traced back.
  const row: CohortQuestion = { id: `cq_${crypto.randomUUID().slice(0, 12)}`, session_id: CEO_SESSION.id, question: text, on_date: today, created_at: new Date().toISOString() };
  await store.insert("cohort_questions", [row as unknown as Record<string, unknown>]);
  return { ok: true, total: (await questionsOf(store)).length };
}

/** HR: group the questions with the AI (checked), else by keywords; saved for the CEO view. */
export async function groupCohort(input: { actorId: string }, store: Store = getStore(), llm: LlmProvider = getLlm("insights")) {
  const [people, qs, today] = await Promise.all([store.all<Employee>("employees"), questionsOf(store), getToday(store)]);
  const me = people.find((e) => e.id === input.actorId);
  if (!me || me.role !== "hr") throw new ActionError("Only HR groups the cohort's questions", 403);
  let themes: Theme[] = keywordThemes(qs);
  let source: "llm" | "rules" = "rules";
  let model: string | null = null;
  let reason: string | null = llm.available ? null : (llm.reason ?? "AI offline");
  if (llm.available && qs.length) {
    try {
      const res = await llm.chat(
        [
          { role: "system", content: COHORT_SYSTEM_PROMPT },
          { role: "user", content: JSON.stringify(qs.map((q) => ({ id: q.id, question: q.question }))) },
        ],
        [],
        { json: true, maxTokens: 600, timeoutMs: 15_000 },
      );
      const check = checkThemes(parseJsonObject(res.content), qs, people);
      if (check.ok) {
        themes = check.themes;
        source = "llm";
        model = res.model ?? llm.model ?? null;
      } else {
        llmReject(res, check.reason);
        reason = `Keyword grouping: ${check.reason}`;
      }
    } catch (e) {
      reason = (e as Error).message.slice(0, 160);
    }
  }
  const row = { id: themesId, kind: "cohort_themes", subject_id: CEO_SESSION.id, content: { themes, total: qs.length }, source, model, reason, on_date: today, created_at: new Date().toISOString() };
  await store.upsert("ai_briefs", row as unknown as Record<string, unknown>);
  return { session: CEO_SESSION, canAsk: false, total: qs.length, themes, source, reason };
}

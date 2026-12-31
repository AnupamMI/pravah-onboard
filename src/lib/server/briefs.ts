// Morning briefs (every person, once per simulated day) and skip-level talking points (the joiner's skip-level manager
// and HR only). The rules build every item from the data; the AI may polish the wording, used only if checkPolish
// passes (same items, same names and numbers); otherwise the rules wording, with the reason. Saved in ai_briefs, so a
// brief is polished at most once per person per day. Never called by the reset.
import "server-only";
import { skipLevelOf } from "@/data/skipLevel";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { parseJsonObject } from "@/lib/agents/insight";
import { checkPolish, morningBrief, POLISH_SYSTEM_PROMPT, SKIP_LEVEL_JOINER_NOTE, skipLevelBrief, type Brief, type BriefData } from "@/lib/briefs";
import { llmReject } from "@/lib/llmReject";
import { DEMO_NOT_SENT } from "@/lib/prejoinPack";
import type { Employee } from "@/lib/types";
import { ActionError, logEvent } from "./actions";
import { getLlm } from "./llm";
import { getStore, loadSnapshot, type Store } from "./store";

export interface SavedBrief {
  id: string;
  kind: "morning" | "skip_level" | "cohort_themes";
  subject_id: string;
  content: Brief;
  source: "llm" | "rules";
  model: string | null;
  reason: string | null;
  on_date: string;
  created_at: string;
}

const soft = async <T,>(p: Promise<T>, fallback: T): Promise<T> => {
  try {
    return await p;
  } catch {
    return fallback;
  }
};

export async function briefData(store: Store): Promise<{ data: BriefData; people: Employee[] }> {
  const snap = await loadSnapshot(store);
  const drafts = await soft(store.all<{ joiner_id: string; kind: string; status: string; content: string }>("ai_drafts"), []);
  return {
    data: { today: snap.today, employees: snap.employees, tasks: snap.tasks, feedback: snap.feedback, nudges: snap.nudges, meetings: snap.meetings ?? [], pulses: snap.pulses, attempts: snap.quiz_attempts, drafts },
    people: snap.employees,
  };
}

/** AI polish of a rules brief; the rules wording if the AI is off, fails or doesn't pass the check. */
export async function polish(brief: Brief, people: Employee[], llm: LlmProvider): Promise<{ brief: Brief; source: "llm" | "rules"; model: string | null; reason: string | null }> {
  if (!llm.available) return { brief, source: "rules", model: null, reason: llm.reason ?? "AI offline" };
  try {
    const res = await llm.chat(
      [
        { role: "system", content: POLISH_SYSTEM_PROMPT },
        { role: "user", content: JSON.stringify({ sections: brief.sections }) },
      ],
      [],
      { json: true, maxTokens: 900, timeoutMs: 15_000 },
    );
    const obj = parseJsonObject(res.content);
    const check = checkPolish(brief.sections, obj, people);
    if (!check.ok) {
      llmReject(res, check.reason);
      return { brief, source: "rules", model: null, reason: `Rules wording: ${check.reason}` };
    }
    return { brief: { ...brief, sections: check.sections }, source: "llm", model: res.model ?? llm.model ?? null, reason: null };
  } catch (e) {
    return { brief, source: "rules", model: null, reason: (e as Error).message.slice(0, 160) };
  }
}

// ------------------------------------------------------------------ morning brief
export async function myMorningBrief(input: { actorId: string; refresh?: boolean }, store: Store = getStore(), llm: LlmProvider = getLlm("insights")): Promise<SavedBrief> {
  const { data, people } = await briefData(store);
  const me = people.find((e) => e.id === input.actorId);
  if (!me) throw new ActionError("Unknown person", 404);
  const id = `mb_${me.id}_${data.today}`;
  const saved = await soft(store.get<SavedBrief>("ai_briefs", id), null);
  if (saved && !input.refresh) return saved;
  const rules = morningBrief(data, me);
  if (!rules) throw new ActionError("Morning briefs are for joiners, managers and HR", 403);
  const out = await polish(rules, people, llm);
  const row: SavedBrief = { id, kind: "morning", subject_id: me.id, content: out.brief, source: out.source, model: out.model, reason: out.reason, on_date: data.today, created_at: new Date().toISOString() };
  await soft(store.upsert("ai_briefs", row as unknown as Record<string, unknown>), undefined);
  return row;
}

/** "Send to me (demo)": nothing is sent; the activity log records the simulated send. */
export async function sendBriefToMe(input: { actorId: string; source?: string }, store: Store = getStore()) {
  const brief = await myMorningBrief({ actorId: input.actorId }, store);
  await logEvent(store, { actor: input.actorId, action: "brief.sent_simulated", entity: "ai_brief", entity_id: brief.id, after: { subject: brief.content.subject, note: DEMO_NOT_SENT }, source: input.source });
  return { sent: false, note: DEMO_NOT_SENT, subject: brief.content.subject };
}

// ------------------------------------------------------------------ skip-level talking points
const canSeeSkip = (actor: Employee, joiner: Employee) => actor.role === "hr" || (actor.role === "manager" && skipLevelOf(joiner) === actor.id);

/** The skip-level manager's list (HR: every joiner): joiners whose skip-level conversation is theirs, and whether it's prepared. */
export async function skipLevelList(input: { actorId: string }, store: Store = getStore()) {
  const { data, people } = await briefData(store);
  const actor = people.find((e) => e.id === input.actorId);
  if (!actor) throw new ActionError("Unknown person", 404);
  if (actor.role !== "hr" && actor.role !== "manager") throw new ActionError("Skip-level talking points are for the skip-level manager and HR", 403);
  const joiners = people.filter((j) => j.role === "joiner" && j.joining_date && canSeeSkip(actor, j));
  const saved = await soft(store.all<SavedBrief>("ai_briefs"), [] as SavedBrief[]);
  return {
    today: data.today,
    joiners: joiners.map((j) => {
      const task = data.tasks.find((t) => t.employee_id === j.id && t.id.endsWith("__skip_level"));
      return { id: j.id, name: j.name, designation: j.designation, manager: people.find((p) => p.id === j.manager_id)?.name ?? null, skipLevel: people.find((p) => p.id === skipLevelOf(j))?.name ?? null, due: task?.due_date ?? null, status: task?.status ?? null, prepared: saved.some((b) => b.id === `skl_${j.id}`) };
    }),
  };
}

export async function skipLevelPoints(input: { actorId: string; joinerId: string; refresh?: boolean }, store: Store = getStore(), llm: LlmProvider = getLlm("insights")): Promise<SavedBrief> {
  const { data, people } = await briefData(store);
  const actor = people.find((e) => e.id === input.actorId);
  const joiner = people.find((e) => e.id === input.joinerId && e.role === "joiner");
  if (!actor || !joiner) throw new ActionError("Unknown person", 404);
  if (!canSeeSkip(actor, joiner)) throw new ActionError("Skip-level talking points are for the skip-level manager and HR", 403);
  const id = `skl_${joiner.id}`;
  const saved = await soft(store.get<SavedBrief>("ai_briefs", id), null);
  if (saved && !input.refresh) return saved;
  const out = await polish(skipLevelBrief(data, joiner), people, llm);
  const row: SavedBrief = { id, kind: "skip_level", subject_id: joiner.id, content: out.brief, source: out.source, model: out.model, reason: out.reason, on_date: data.today, created_at: new Date().toISOString() };
  await soft(store.upsert("ai_briefs", row as unknown as Record<string, unknown>), undefined);
  await logEvent(store, { actor: actor.id, action: "skip_level.prepared", entity: "ai_brief", entity_id: id, after: { joiner_id: joiner.id, source: out.source } });
  return row;
}

/** What the joiner sees: only that it's being prepared (never the content). */
export async function skipLevelStatus(input: { actorId: string }, store: Store = getStore()) {
  const people = await store.all<Employee>("employees");
  const me = people.find((e) => e.id === input.actorId);
  if (!me) throw new ActionError("Unknown person", 404);
  if (me.role !== "joiner") throw new ActionError("For joiners", 403);
  const saved = await soft(store.get<SavedBrief>("ai_briefs", `skl_${me.id}`), null);
  return { prepared: !!saved, note: saved ? SKIP_LEVEL_JOINER_NOTE : null };
}

// The pre-joining pack (server). The agent writes one draft per pre-joining activity — welcome email, manager brief,
// success measures, KRAs, manager & buddy call slots, IT readiness reminder — when HR adds a joiner (and for any
// pre-Day-1 joiner without a pack), or on demand ("Draft with AI"). One batched LLM call writes the text drafts; each
// must pass checkDraft (no names, dates or times that aren't in the data) or it's the rules wording. Call slots always
// come from the meetings engine. A person approves everything; Autopilot may send only an untouched welcome email.
// Sends are simulated ("Demo — not really sent"). Who: HR and the joiner's manager manage the pack; the joiner sees
// their sent welcome email and approved KRAs (and confirms the KRAs); buddies see none of it.
import "server-only";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { parseJsonObject } from "@/lib/agents/insight";
import { AUTOPILOT_ACTOR, draftAutopilotClass } from "@/lib/autopilot";
import { llmReject } from "@/lib/llmReject";
import { placeWithoutClashes } from "@/lib/meetings";
import { callMeetings, checkDraft, DEMO_NOT_SENT, DRAFT_KINDS, DRAFT_META, draftId, LLM_KINDS, packFacts, PACK_SYSTEM_PROMPT, packUserMessage, rulesDraft, type AiDraft, type DraftKind, type PackFacts } from "@/lib/prejoinPack";
import type { Employee } from "@/lib/types";
import { ActionError, logEvent } from "./actions";
import { choiceLine, chooseStrategy, type Choice } from "@/lib/learning";
import { getLlm } from "./llm";
import { recordDraftChoice, rewardDraftRejected, rewardDraftSent, strategyStats } from "./learning";
import { getStore, loadSnapshot, type Store } from "./store";

type Ctx = Awaited<ReturnType<typeof loadCtx>>;

async function loadCtx(store: Store, joinerId: string) {
  const [snap, drafts] = await Promise.all([loadSnapshot(store), store.all<AiDraft>("ai_drafts")]);
  const joiner = snap.employees.find((e) => e.id === joinerId && e.role === "joiner");
  if (!joiner) throw new ActionError("Joiner not found", 404);
  if (!joiner.joining_date) throw new ActionError("This joiner has no joining date yet", 400);
  return { snap, joiner, drafts: drafts.filter((d) => d.joiner_id === joinerId), facts: packFacts(joiner, snap.employees, snap.tasks, snap.meetings ?? [], snap.today) };
}

const canManage = (actor: Employee, joiner: Employee) => actor.role === "hr" || (actor.role === "manager" && joiner.manager_id === actor.id);

function actorOf(ctx: Ctx, actorId: string): Employee {
  const actor = ctx.snap.employees.find((e) => e.id === actorId);
  if (!actor) throw new ActionError("Unknown person", 404);
  return actor;
}
function requireManager(ctx: Ctx, actorId: string): Employee {
  const actor = actorOf(ctx, actorId);
  if (!canManage(actor, ctx.joiner)) throw new ActionError(`Only HR or ${ctx.joiner.name.split(" ")[0]}'s manager can do this`, 403);
  return actor;
}

const now = () => new Date().toISOString();

/** The welcome email's style for this draft. The key includes how many were written before, so a regenerate can differ. */
async function chooseWelcome(store: Store, joinerId: string, drafts: AiDraft[], today: string, person: Employee | null): Promise<Choice> {
  const existing = drafts.find((d) => d.kind === "welcome_email");
  if (existing && person) await rewardDraftRejected(store, existing.id, person, today);
  const stats = await strategyStats(store);
  const tries = await draftChoiceCount(store, draftId(joinerId, "welcome_email"));
  return chooseStrategy("welcome_email", `welcome_email|${joinerId}|${tries}`, stats);
}
async function draftChoiceCount(store: Store, id: string) {
  try {
    return (await store.all<{ kind: string; nudge_id: string | null }>("reward_events")).filter((e) => e.kind === "choice" && e.nudge_id?.startsWith(id)).length;
  } catch {
    return 0;
  }
}

/** The measures the KRAs are built from: the approved ones if there are any, else the current draft. */
function measuresFor(drafts: AiDraft[], facts: PackFacts): { text: string; approved: boolean } {
  const m = drafts.find((d) => d.kind === "success_measures");
  if (!m) return { text: rulesDraft("success_measures", facts), approved: false };
  return { text: m.content, approved: m.status === "approved" };
}

/** One LLM call for the asked kinds. Returns the drafts that passed the checks (and why the others didn't). */
async function writeWithLlm(kinds: DraftKind[], ctx: Ctx, measures: string, llm: LlmProvider, welcome: "short" | "detailed" = "detailed"): Promise<{ texts: Map<DraftKind, string>; model: string | null; reason: string | null }> {
  const ask = kinds.filter((k): k is (typeof LLM_KINDS)[number] => (LLM_KINDS as readonly string[]).includes(k));
  if (!ask.length) return { texts: new Map(), model: null, reason: null };
  if (!llm.available) return { texts: new Map(), model: null, reason: llm.reason ?? "No LLM key set" };
  try {
    const res = await llm.chat(
      [
        { role: "system", content: PACK_SYSTEM_PROMPT },
        { role: "user", content: packUserMessage(ask, ctx.facts, measures, welcome) },
      ],
      [],
      { json: true, maxTokens: 450 * ask.length, timeoutMs: 20_000 },
    );
    const obj = parseJsonObject(res.content) as Record<string, unknown> | null;
    if (!obj) throw llmReject(res, "The pack wasn't JSON");
    const texts = new Map<DraftKind, string>();
    const fails: string[] = [];
    for (const k of ask) {
      const text = typeof obj[k] === "string" ? (obj[k] as string).trim() : "";
      const check = text ? checkDraft(k, text, ctx.facts, ctx.snap.employees) : { ok: false, reason: "missing" };
      if (check.ok) texts.set(k, text);
      else fails.push(`${DRAFT_META[k].title}: ${check.reason}`);
    }
    if (fails.length) llmReject(res, fails.join("; ")); // marked in the AI audit; the passing drafts are still used
    return { texts, model: res.model ?? llm.model ?? null, reason: fails.length ? `Rules wording for ${fails.join("; ")}` : null };
  } catch (e) {
    return { texts: new Map(), model: null, reason: (e as Error).message };
  }
}

export interface PackResult {
  drafts: AiDraft[];
  /** Why some or all drafts are the rules wording (AI offline, a failed check), or null. */
  reason: string | null;
}

/**
 * Writes (or rewrites) drafts. `kinds` omitted = the whole pack; `onlyMissing` keeps drafts that exist (Add joiner and
 * the agent). A sent draft is never rewritten; regenerating an approved one puts it back to "draft".
 */
export async function generatePack(
  input: { actorId: string; joinerId: string; kinds?: DraftKind[]; onlyMissing?: boolean; useLlm?: boolean; source?: string },
  store: Store = getStore(),
  llm: LlmProvider = getLlm("agents"),
): Promise<PackResult> {
  const ctx = await loadCtx(store, input.joinerId);
  const agent = input.actorId.startsWith("agent:");
  if (!agent) requireManager(ctx, input.actorId);
  let kinds = input.kinds ?? [...DRAFT_KINDS];
  if (input.onlyMissing) kinds = kinds.filter((k) => !ctx.drafts.some((d) => d.kind === k));
  const sent = kinds.filter((k) => ctx.drafts.find((d) => d.kind === k)?.status === "sent");
  if (input.kinds?.length === 1 && sent.length) throw new ActionError(`The ${DRAFT_META[sent[0]].title.toLowerCase()} was already sent`, 409);
  kinds = kinds.filter((k) => !sent.includes(k));
  if (!kinds.length) return { drafts: ctx.drafts, reason: null };

  // KRAs come from the success measures: the approved ones, or the ones being written now.
  const measures = measuresFor(ctx.drafts, ctx.facts);
  // Outcome learning: the welcome email's style (short | detailed) by Thompson sampling; a person regenerating the
  // previous one counts as a rejection of its style.
  const welcome = kinds.includes("welcome_email") ? await chooseWelcome(store, ctx.joiner.id, ctx.drafts, ctx.snap.today, agent ? null : actorOf(ctx, input.actorId)) : null;
  const style = (welcome?.arm ?? "detailed") as "short" | "detailed";
  const llmOut = input.useLlm === false ? { texts: new Map<DraftKind, string>(), model: null, reason: "Written by the rules (no AI on this run)" } : await writeWithLlm(kinds, ctx, measures.text, llm, style);
  const newMeasures = kinds.includes("success_measures") ? (llmOut.texts.get("success_measures") ?? rulesDraft("success_measures", ctx.facts)) : measures.text;
  const measuresApproved = !kinds.includes("success_measures") && measures.approved;

  const at = now();
  const written: AiDraft[] = [];
  for (const kind of kinds) {
    const ai = llmOut.texts.get(kind);
    const existing = ctx.drafts.find((d) => d.kind === kind);
    const row: AiDraft = {
      id: draftId(ctx.joiner.id, kind),
      joiner_id: ctx.joiner.id,
      kind,
      content: ai ?? rulesDraft(kind, ctx.facts, newMeasures, measuresApproved, style),
      status: "draft",
      generated_by: ai ? "llm" : "rules",
      model: ai ? llmOut.model : null,
      seeded: false,
      data: kind === "calls" ? { slots: ctx.facts.calls } : kind === "welcome_email" && welcome ? { strategy: { arm: welcome.arm, how: welcome.how, line: choiceLine(welcome) } } : null,
      approved_by: null,
      approved_at: null,
      confirmed_by: null,
      confirmed_at: null,
      created_at: existing?.created_at ?? at,
      updated_at: at,
    };
    await store.upsert("ai_drafts", row as unknown as Record<string, unknown>);
    written.push(row);
  }
  if (welcome) await recordDraftChoice(store, draftId(ctx.joiner.id, "welcome_email"), ctx.joiner.id, welcome, ctx.snap.today);
  await logEvent(store, {
    actor: input.actorId,
    action: "draft.generated",
    entity: "ai_draft",
    entity_id: ctx.joiner.id,
    after: { kinds, llm: written.filter((d) => d.generated_by === "llm").map((d) => d.kind), model: llmOut.model, reason: llmOut.reason },
    source: input.source,
  });
  const drafts = [...ctx.drafts.filter((d) => !kinds.includes(d.kind)), ...written];
  return { drafts: sortDrafts(drafts), reason: llmOut.reason };
}

const sortDrafts = (ds: AiDraft[]) => [...ds].sort((a, b) => DRAFT_KINDS.indexOf(a.kind) - DRAFT_KINDS.indexOf(b.kind));

async function loadDraft(store: Store, id: string): Promise<{ ctx: Ctx; draft: AiDraft }> {
  const draft = await store.get<AiDraft>("ai_drafts", id);
  if (!draft) throw new ActionError("Draft not found", 404);
  const ctx = await loadCtx(store, draft.joiner_id);
  return { ctx, draft };
}

/** A person edits a draft: it becomes "edited" and still needs approval. */
export async function editDraft(input: { actorId: string; draftId: string; content: string; source?: string }, store: Store = getStore()) {
  const { ctx, draft } = await loadDraft(store, input.draftId);
  requireManager(ctx, input.actorId);
  if (draft.status === "sent") throw new ActionError("Already sent — it can't be changed", 409);
  if (draft.kind === "calls") throw new ActionError("Change a call's time from the calendar after it's booked", 400);
  const content = input.content.trim();
  if (content.length < 10) throw new ActionError("The draft is too short", 400);
  const row = { ...draft, content, status: "edited" as const, approved_by: null, approved_at: null, confirmed_by: null, confirmed_at: null, updated_at: now() };
  await store.update("ai_drafts", draft.id, { content, status: "edited", approved_by: null, approved_at: null, confirmed_by: null, confirmed_at: null, updated_at: row.updated_at });
  await logEvent(store, { actor: input.actorId, action: "draft.edited", entity: "ai_draft", entity_id: draft.id, before: { status: draft.status }, after: { status: "edited", kind: draft.kind }, source: input.source });
  return row;
}

/**
 * Approves a draft. Welcome email and IT reminder: approved = "sent" (simulated). Calls: books the slots (placed again
 * so nobody is double-booked). KRAs: only after the success measures are approved; the joiner then confirms.
 * Autopilot (`opts.autopilot`) may approve only what draftAutopilotClass allows (an untouched welcome email).
 */
export async function approveDraft(input: { actorId: string; draftId: string; source?: string }, store: Store = getStore(), opts: { autopilot?: boolean } = {}) {
  const { ctx, draft } = await loadDraft(store, input.draftId);
  if (opts.autopilot) {
    if (input.actorId !== AUTOPILOT_ACTOR || !draftAutopilotClass(draft).auto) throw new ActionError("Autopilot can't approve this draft", 403);
  } else requireManager(ctx, input.actorId);
  if (draft.status === "sent" || draft.status === "approved") throw new ActionError("Already decided", 409, true);
  if (draft.kind === "kra") {
    const m = ctx.drafts.find((d) => d.kind === "success_measures");
    if (m?.status !== "approved") throw new ActionError("Approve the success measures first: the KRAs are built from them", 409);
  }
  const at = now();
  const status = DRAFT_META[draft.kind].sends ? ("sent" as const) : ("approved" as const);
  if (draft.kind === "calls") {
    const slots = draft.data?.slots ?? [];
    const booked = ctx.snap.meetings ?? [];
    const fresh = callMeetings(ctx.joiner, slots, ctx.snap.today).filter((m) => !booked.some((b) => b.id === m.id));
    const placed = placeWithoutClashes(fresh, booked, ctx.snap.employees);
    if (placed.length) await store.insert("meetings", placed as unknown as Record<string, unknown>[]);
  }
  await store.update("ai_drafts", draft.id, { status, approved_by: input.actorId, approved_at: at, updated_at: at });
  if (draft.kind === "welcome_email") await rewardDraftSent(store, draft.id, ctx.snap.today);
  const kindTitle = DRAFT_META[draft.kind].title;
  await logEvent(store, {
    actor: input.actorId,
    action: status === "sent" ? "draft.sent_simulated" : "draft.approved",
    entity: "ai_draft",
    entity_id: draft.id,
    before: { status: draft.status },
    after: { status, kind: draft.kind, joiner_id: draft.joiner_id, title: kindTitle, ...(status === "sent" ? { note: DEMO_NOT_SENT } : {}) },
    source: input.source,
  });
  if (opts.autopilot) await logEvent(store, { actor: AUTOPILOT_ACTOR, action: "draft.auto_approved", entity: "ai_draft", entity_id: draft.id, after: { kind: draft.kind, joiner_id: draft.joiner_id, rule: draftAutopilotClass(draft).rule } });
  return { ...draft, status, approved_by: input.actorId, approved_at: at, updated_at: at };
}

/** The joiner confirms their KRAs after the manager approved them. */
export async function confirmKra(input: { actorId: string; joinerId: string; source?: string }, store: Store = getStore()) {
  const ctx = await loadCtx(store, input.joinerId);
  if (input.actorId !== ctx.joiner.id) throw new ActionError("Only the joiner confirms their own KRAs", 403);
  const kra = ctx.drafts.find((d) => d.kind === "kra");
  if (!kra || kra.status !== "approved") throw new ActionError("Your manager approves the KRAs first", 409);
  if (kra.confirmed_by) throw new ActionError("Already confirmed", 409, true);
  const at = now();
  await store.update("ai_drafts", kra.id, { confirmed_by: ctx.joiner.id, confirmed_at: at, updated_at: at });
  await logEvent(store, { actor: ctx.joiner.id, action: "draft.kra_confirmed", entity: "ai_draft", entity_id: kra.id, after: { kind: "kra" }, source: input.source });
  return { ...kra, confirmed_by: ctx.joiner.id, confirmed_at: at };
}

/** What this person may see of a joiner's pack. */
export async function listPack(input: { actorId: string; joinerId: string }, store: Store = getStore()): Promise<{ drafts: AiDraft[]; canManage: boolean }> {
  const ctx = await loadCtx(store, input.joinerId);
  const actor = actorOf(ctx, input.actorId);
  if (canManage(actor, ctx.joiner)) return { drafts: sortDrafts(ctx.drafts), canManage: true };
  if (actor.id === ctx.joiner.id) return { drafts: sortDrafts(ctx.drafts.filter((d) => (d.kind === "welcome_email" && d.status === "sent") || (d.kind === "kra" && d.status === "approved"))), canManage: false };
  throw new ActionError("The pre-joining pack is for HR, the manager and the joiner", 403);
}

/** The agent: every pre-Day-1 joiner in scope gets the drafts they're missing. Rules only when `useLlm` is false. */
export async function fillPacks(store: Store, opts: { joinerIds?: string[]; useLlm: boolean; llm?: LlmProvider }): Promise<string[]> {
  const [snap, drafts] = await Promise.all([loadSnapshot(store), store.all<AiDraft>("ai_drafts").catch(() => [] as AiDraft[])]);
  const scope = opts.joinerIds ? new Set(opts.joinerIds) : null;
  const todo = snap.employees.filter((e) => e.role === "joiner" && e.joining_date && e.joining_date > snap.today && (!scope || scope.has(e.id)) && DRAFT_KINDS.some((k) => !drafts.some((d) => d.joiner_id === e.id && d.kind === k)));
  for (const j of todo) await generatePack({ actorId: "agent:journey", joinerId: j.id, onlyMissing: true, useLlm: opts.useLlm }, store, opts.llm ?? getLlm("agents"));
  return todo.map((j) => j.id);
}

/** Autopilot's step for the pack: "send" every untouched welcome email in scope. */
export async function autopilotDrafts(store: Store, opts: { joinerIds?: string[] } = {}): Promise<string[]> {
  const drafts = await store.all<AiDraft>("ai_drafts").catch(() => [] as AiDraft[]);
  const scope = opts.joinerIds ? new Set(opts.joinerIds) : null;
  const out: string[] = [];
  for (const d of drafts.filter((x) => (!scope || scope.has(x.joiner_id)) && draftAutopilotClass(x).auto)) {
    try {
      await approveDraft({ actorId: AUTOPILOT_ACTOR, draftId: d.id, source: "autopilot" }, store, { autopilot: true });
      out.push(d.id);
    } catch (e) {
      if (!(e instanceof ActionError && (e.status === 409 || e.status === 404))) throw e;
    }
  }
  return out;
}


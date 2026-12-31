// Past-cohort learning (server): the "What worked for past joiners" panel, mentor suggestions and the shadowing
// booking, go-live readiness and the manager's decision, and the AI learning plan for Job-Specific Training.
// Rules decide every number (src/lib/pastCohort.ts); the AI only rewords a pattern (checked against the stats) and
// drafts a learning plan (validated, then a second model reviews its check). Nothing here runs on the reset.
// Who sees what: HR all of it; a manager their own joiners (mentor name, role and reason — never scores); a joiner
// their own plan and mentor name/role only; a buddy nothing.
import "server-only";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { parseJsonObject } from "@/lib/agents/insight";
import { PAST_COHORT, PAST_COHORT_LABEL, type PastJoiner } from "@/data/pastCohort";
import { hashKey } from "@/lib/aiUsage";
import { addDays, formatDate, journeyDay } from "@/lib/dates";
import { LlmReview, learningDoc, PLAN_SYSTEM_PROMPT, planId, planUserMessage, REVIEW_SYSTEM_PROMPT, reviewUserMessage, rulesPlan, validatePlan, practiceOf, type LearningPlan } from "@/lib/learningPlan";
import { llmReject } from "@/lib/llmReject";
import { placeWithoutClashes } from "@/lib/meetings";
import { CORRELATION_NOTE, goLiveReadiness, mentorForJoiner, patternSentence, practiceChecklist, READINESS_NOTE, readinessDue, successPatterns, suggestMentors, validPatternSentence, wantsMentor, type Pattern } from "@/lib/pastCohort";
import { grade, publicQuestions } from "@/lib/quiz";
import type { Employee, Meeting, Snapshot } from "@/lib/types";
import { ActionError, logEvent, updateTaskStatus } from "./actions";
import { cacheGet, cacheSet } from "./ai";
import { getLlm } from "./llm";
import { getStore, loadSnapshot, type Store } from "./store";

/** The cohort from its table (migration 027); the same rows from code if the table is empty or missing. */
export async function pastCohortRows(store: Store): Promise<PastJoiner[]> {
  try {
    const rows = await store.all<PastJoiner>("past_cohort");
    return rows.length ? rows.map((r) => ({ ...r, years_in_role: Number(r.years_in_role) })).sort((a, b) => a.id.localeCompare(b.id)) : PAST_COHORT;
  } catch {
    return PAST_COHORT;
  }
}

const patternKey = (p: Pattern) => `pattern:${p.id}:${hashKey(patternSentence(p))}`;

function actorIn(snap: Snapshot, actorId: string): Employee {
  const a = snap.employees.find((e) => e.id === actorId);
  if (!a) throw new ActionError("Unknown person", 404);
  return a;
}
function joinerIn(snap: Snapshot, joinerId: string): Employee {
  const j = snap.employees.find((e) => e.id === joinerId && e.role === "joiner");
  if (!j) throw new ActionError("Joiner not found", 404);
  return j;
}
const manages = (actor: Employee, joiner: Employee) => actor.role === "hr" || (actor.role === "manager" && joiner.manager_id === actor.id);
export const shadowingMeetingId = (joinerId: string) => `mt_${joinerId.replace(/^emp_/, "")}_shadowing`;
const wantsMentorIn = (snap: Snapshot, j: Employee) => wantsMentor(j, snap.tasks, snap.today);
const readinessDueIn = (snap: Snapshot, j: Employee) => readinessDue(j, snap.today);

async function plansIn(store: Store): Promise<LearningPlan[]> {
  try {
    return await store.all<LearningPlan>("learning_plans");
  } catch {
    return [];
  }
}

function planFor(snap: Snapshot, j: Employee, saved: LearningPlan[]): LearningPlan | null {
  const own = saved.find((p) => p.joiner_id === j.id);
  if (own) return { ...own, saved: true };
  const doc = learningDoc(j, snap.documents);
  return doc ? rulesPlan(j, doc) : null;
}
/** A plan for the browser: the check without its answers. */
const planOut = (p: LearningPlan | null) => (p ? { ...p, questions: publicQuestions(p.questions) } : null);

export interface LearningViewOpts {
  actorId: string;
}
/** Everything the past-cohort features show, scoped to the viewer. */
export async function learningView(input: LearningViewOpts, store: Store = getStore()) {
  const [snap, cohort, saved] = await Promise.all([loadSnapshot(store), pastCohortRows(store), plansIn(store)]);
  const actor = actorIn(snap, input.actorId);
  const joiners = snap.employees.filter((e) => e.role === "joiner" && (actor.role === "hr" || (actor.role === "manager" && e.manager_id === actor.id) || e.id === actor.id));
  if (actor.role === "buddy") return { label: PAST_COHORT_LABEL, role: actor.role, joiners: [] };
  const meetings = snap.meetings ?? [];
  const perJoiner = joiners.map((j) => {
    const mentors = wantsMentorIn(snap, j) ? suggestMentors(j, cohort) : [];
    const booked = meetings.find((m) => m.id === shadowingMeetingId(j.id) && m.status !== "cancelled") ?? null;
    const base = {
      id: j.id,
      name: j.name,
      designation: j.designation,
      department: j.department,
      day: j.joining_date ? journeyDay(j.joining_date, snap.today) : null,
      plan: planOut(planFor(snap, j, saved)),
      checklist: practiceChecklist(j.department, cohort).map((c) => ({ step: c.step, source: `${c.source.label} (${c.source.scope}): ${c.source.pWith}% vs ${c.source.pWithout}%, n = ${c.source.nWith + c.source.nWithout}` })),
      shadowing: booked ? { date: booked.date, start: booked.start_time, end: booked.end_time, title: booked.title } : null,
    };
    if (actor.id === j.id) {
      // The joiner: name, role and "mentor" only. Readiness is the manager's estimate, not shown to the joiner.
      return { ...base, mentors: mentors.slice(0, 1).map(mentorForJoiner), readiness: null };
    }
    const readiness = readinessDueIn(snap, j) ? goLiveReadiness(j, snap.tasks, snap.quiz_attempts ?? [], snap.feedback, cohort) : null;
    return {
      ...base,
      mentors: actor.role === "hr" ? mentors : mentors.map((m) => ({ ...mentorForJoiner(m), reason: m.reason, sameRole: m.sameRole })),
      readiness: readiness ? { ...readiness, note: READINESS_NOTE, decision: goLiveDecision(snap, j) } : null,
    };
  });
  let patterns: { id: string; scope: string; label: string; n: number; nWith: number; nWithout: number; pWith: number; pWithout: number; lift: number; early: boolean; sentence: string; source: "rules" | "llm" }[] = [];
  if (actor.role === "hr") {
    const ps = successPatterns(cohort);
    patterns = await Promise.all(
      ps.map(async (p) => {
        const ai = await cacheGet<{ text: string }>(patternKey(p), "insights", store);
        const ok = ai?.text && validPatternSentence(ai.text, p);
        return { id: p.id, scope: p.scope, label: p.label, n: p.n, nWith: p.nWith, nWithout: p.nWithout, pWith: p.pWith, pWithout: p.pWithout, lift: p.lift, early: p.early, sentence: ok ? ai!.text : patternSentence(p), source: ok ? ("llm" as const) : ("rules" as const) };
      }),
    );
  }
  return { label: PAST_COHORT_LABEL, note: CORRELATION_NOTE, role: actor.role, cohortSize: actor.role === "hr" ? cohort.length : undefined, patterns, joiners: perJoiner };
}

/** The manager's last go-live decision for a joiner (from the events), or null. */
function goLiveDecision(snap: Snapshot, j: Employee): { action: "approved" | "extended"; by: string; days?: number } | null {
  const ev = [...(snap.events ?? [])].reverse().find((e) => (e.action === "golive.approved" || e.action === "golive.extended") && e.entity_id === j.id);
  if (!ev) return null;
  const after = (ev.after ?? {}) as { days?: number; by_name?: string };
  return { action: ev.action === "golive.approved" ? "approved" : "extended", by: after.by_name ?? ev.actor, days: after.days };
}

// ------------------------------------------------------------------ AI wording of the patterns (HR, on demand)
export const PATTERN_PROMPT =
  "Rewrite each statistic about past joiners as ONE plain-English sentence for an HR team. Use ONLY the numbers given, " +
  "keep the sample size, and say it is a correlation, not proof. No names. Reply with JSON only: " +
  '{"items":[{"id":"…","text":"…"}]}.';

/** One batched call; each sentence is kept only if every number in it matches the computed stats. */
export async function explainPatterns(input: { actorId: string }, store: Store = getStore(), llm: LlmProvider = getLlm("insights")) {
  const snap = await loadSnapshot(store);
  if (actorIn(snap, input.actorId).role !== "hr") throw new ActionError("Only HR can do this", 403);
  const ps = successPatterns(await pastCohortRows(store));
  if (!llm.available) return { written: 0, rejected: 0, offline: true, reason: llm.reason ?? "No LLM key set" };
  let written = 0;
  let rejected = 0;
  try {
    const res = await llm.chat(
      [
        { role: "system", content: PATTERN_PROMPT },
        { role: "user", content: `<data>${JSON.stringify(ps.map((p) => ({ id: p.id, stat: patternSentence(p) })))}</data>` },
      ],
      [],
      { json: true, maxTokens: 120 * ps.length, timeoutMs: 25_000 },
    );
    const obj = parseJsonObject(res.content) as { items?: { id?: string; text?: string }[] } | null;
    for (const p of ps) {
      const t = obj?.items?.find((i) => i.id === p.id)?.text?.trim();
      if (t && validPatternSentence(t, p)) {
        await cacheSet(patternKey(p), "insights", { text: t }, null, store);
        written++;
      } else rejected++;
    }
    if (rejected) llmReject(res, `${rejected} pattern sentence(s) failed the number check`);
  } catch (e) {
    return { written, rejected, offline: false, reason: (e as Error).message };
  }
  return { written, rejected, offline: false, reason: null };
}

// ------------------------------------------------------------------ book a shadowing session (manager's click)
export async function bookShadowing(input: { actorId: string; joinerId: string; mentorId: string; source?: string }, store: Store = getStore()) {
  const [snap, cohort] = await Promise.all([loadSnapshot(store), pastCohortRows(store)]);
  const actor = actorIn(snap, input.actorId);
  const joiner = joinerIn(snap, input.joinerId);
  if (!manages(actor, joiner)) throw new ActionError(`Only HR or ${joiner.name.split(" ")[0]}'s manager can book this`, 403);
  const mentor = suggestMentors(joiner, cohort).find((m) => m.id === input.mentorId);
  if (!mentor) throw new ActionError("That mentor isn't suggested for this joiner", 400);
  const meetings = snap.meetings ?? [];
  const id = shadowingMeetingId(joiner.id);
  const existing = meetings.find((m) => m.id === id && m.status !== "cancelled");
  if (existing) throw new ActionError(`Already booked: ${formatDate(existing.date)} ${existing.start_time}`, 409);
  const fresh: Meeting = {
    id,
    title: `Role shadowing with ${mentor.name} (mentor)`,
    kind: "shadowing",
    joiner_id: joiner.id,
    attendee_ids: [joiner.id],
    date: nextWorkday(snap.today),
    start_time: "14:30",
    end_time: "16:00",
    location: "AceVector Bengaluru",
    link: null,
    status: "scheduled",
    task_id: `${joiner.id}__role_shadowing`,
    prev_slot: null,
    reschedule_reason: null,
    rescheduled_on: null,
    request: null,
    done_on: null,
    created_on: snap.today,
  };
  const [placed] = placeWithoutClashes([fresh], meetings, snap.employees);
  await store.insert("meetings", [placed as unknown as Record<string, unknown>]);
  await logEvent(store, { actor: actor.id, action: "shadowing.booked", entity: "meeting", entity_id: id, after: { joiner_id: joiner.id, mentor: mentor.name, mentor_role: mentor.designation, date: placed.date, start: placed.start_time, reason: mentor.reason }, source: input.source });
  return { meeting: placed, mentor: mentorForJoiner(mentor) };
}
function nextWorkday(d: string): string {
  let x = addDays(d, 1);
  while ([0, 6].includes(new Date(`${x}T00:00:00Z`).getUTCDay())) x = addDays(x, 1);
  return x;
}

// ------------------------------------------------------------------ go-live: the manager decides
export async function decideGoLive(input: { actorId: string; joinerId: string; decision: "approve" | "extend"; days?: number; source?: string }, store: Store = getStore()) {
  const [snap, cohort] = await Promise.all([loadSnapshot(store), pastCohortRows(store)]);
  const actor = actorIn(snap, input.actorId);
  const joiner = joinerIn(snap, input.joinerId);
  if (!(actor.role === "manager" && joiner.manager_id === actor.id)) throw new ActionError(`Only ${joiner.name.split(" ")[0]}'s manager decides go-live`, 403);
  const task = snap.tasks.find((t) => t.id === `${joiner.id}__go_live`);
  if (!task) throw new ActionError("This plan has no go-live step", 400);
  if (task.status === "completed") throw new ActionError(`${joiner.name.split(" ")[0]} is already live`, 409);
  const r = goLiveReadiness(joiner, snap.tasks, snap.quiz_attempts ?? [], snap.feedback, cohort);
  const evidence = { score: r.score, benchmark: r.benchmark.score, verdict: r.verdict, signals: r.signals.map((s) => `${s.label}: ${s.value}`) };
  if (input.decision === "approve") {
    await updateTaskStatus({ actorId: actor.id, taskId: task.id, status: "completed", source: input.source }, store);
    await logEvent(store, { actor: actor.id, action: "golive.approved", entity: "employee", entity_id: joiner.id, after: { ...evidence, by_name: actor.name }, source: input.source });
    return { decision: "approved" as const };
  }
  const days = Math.max(1, Math.min(30, Math.round(input.days ?? r.extendDays ?? 5)));
  const due = addDays(task.due_date, days);
  await store.update("tasks", task.id, { due_date: due, start_date: task.start_date > due ? due : task.start_date, updated_by: actor.id });
  await logEvent(store, { actor: actor.id, action: "golive.extended", entity: "employee", entity_id: joiner.id, before: { due_date: task.due_date }, after: { ...evidence, days, due_date: due, steps: r.steps, by_name: actor.name }, source: input.source });
  return { decision: "extended" as const, days, due_date: due };
}

// ------------------------------------------------------------------ the AI learning plan (on demand, saved)
export async function generateLearningPlan(
  input: { actorId: string; joinerId: string; source?: string },
  store: Store = getStore(),
  llm: LlmProvider = getLlm("quizzes"),
  reviewer: LlmProvider = getLlm("review"),
) {
  const [snap, cohort] = await Promise.all([loadSnapshot(store), pastCohortRows(store)]);
  const actor = actorIn(snap, input.actorId);
  const joiner = joinerIn(snap, input.joinerId);
  if (!manages(actor, joiner) && actor.id !== joiner.id) throw new ActionError("Only the joiner, their manager or HR can do this", 403);
  const doc = learningDoc(joiner, snap.documents);
  if (!doc) throw new ActionError(`No approved learning path for ${joiner.department}`, 400);
  const rules = rulesPlan(joiner, doc);
  const at = new Date().toISOString();
  let plan: LearningPlan = { ...rules, practice: practiceOf(practiceChecklist(joiner.department, cohort)), saved: true, created_by: actor.id, created_at: at };
  let reason: string | null = null;
  if (llm.available) {
    try {
      const res = await llm.chat(
        [
          { role: "system", content: PLAN_SYSTEM_PROMPT },
          { role: "user", content: planUserMessage(joiner, doc) },
        ],
        [],
        { json: true, maxTokens: 1800, timeoutMs: 25_000 },
      );
      const v = validatePlan(parseJsonObject(res.content), joiner, doc);
      if (!v) {
        llmReject(res, "The learning plan didn't pass the checks");
        reason = "The AI plan didn't pass the checks: rules plan used";
      } else {
        // The second check: another model call reviews the questions against the document.
        const review = await reviewCheck(doc, v.check, reviewer);
        if (review.verdict === "pass") plan = { ...plan, topics: v.topics, questions: v.check, generated_by: "llm", model: res.model ?? llm.model ?? null, review };
        else {
          plan = { ...plan, topics: v.topics, generated_by: "llm", model: res.model ?? llm.model ?? null, review };
          reason = `The second check ${review.verdict === "fail" ? "failed" : "didn't run"} (${review.reason}): the pre-written check is used`;
        }
      }
    } catch (e) {
      reason = `AI offline: ${(e as Error).message}`;
    }
  } else reason = `AI offline: ${llm.reason ?? "no LLM key set"}`;
  await store.upsert("learning_plans", plan as unknown as Record<string, unknown>);
  await logEvent(store, { actor: actor.id, action: "learning_plan.generated", entity: "employee", entity_id: joiner.id, after: { plan_id: planId(joiner.id), generated_by: plan.generated_by, topics: plan.topics.length, review: plan.review?.verdict ?? null }, source: input.source });
  return { plan: planOut(plan), reason };
}

async function reviewCheck(doc: Parameters<typeof reviewUserMessage>[0], qs: LearningPlan["questions"], reviewer: LlmProvider): Promise<NonNullable<LearningPlan["review"]>> {
  if (!reviewer.available) return { verdict: "fail", reason: "the reviewer model is offline", model: null };
  try {
    const res = await reviewer.chat(
      [
        { role: "system", content: REVIEW_SYSTEM_PROMPT },
        { role: "user", content: reviewUserMessage(doc, qs) },
      ],
      [],
      { json: true, maxTokens: 300, timeoutMs: 20_000 },
    );
    const p = LlmReview.safeParse(parseJsonObject(res.content));
    if (!p.success) {
      llmReject(res, "Review reply didn't match the expected JSON");
      return { verdict: "fail", reason: "the review reply wasn't valid", model: res.model ?? reviewer.model ?? null };
    }
    return { ...p.data, model: res.model ?? reviewer.model ?? null };
  } catch (e) {
    return { verdict: "fail", reason: (e as Error).message.slice(0, 120), model: null };
  }
}

/** Practice only: grade the plan's short check (nothing is stored, the plan task isn't changed). */
export async function gradePlanCheck(input: { actorId: string; joinerId: string; answers: (number | null)[] }, store: Store = getStore()) {
  const [snap, saved] = await Promise.all([loadSnapshot(store), plansIn(store)]);
  const actor = actorIn(snap, input.actorId);
  const joiner = joinerIn(snap, input.joinerId);
  if (actor.id !== joiner.id && !manages(actor, joiner)) throw new ActionError("Not your plan", 403);
  const plan = planFor(snap, joiner, saved);
  if (!plan || !plan.questions.length) throw new ActionError("This plan has no check", 400);
  const g = grade(plan.questions, input.answers, snap.documents);
  return { score: g.score, total: g.total, results: g.results };
}

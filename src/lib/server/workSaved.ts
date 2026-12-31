// "AI did this for you" (server, HR only): gathers the rows summariseWork counts (src/lib/workSaved.ts). Read-only.
import { skipLevelOf } from "@/data/skipLevel";
import "server-only";
import { seedScenarioBank } from "@/data/scenarioSeed";
import type { AgentMessage, AppEvent, Nudge } from "@/lib/types";
import { summariseWork, type WorkInput, type WorkSummary } from "@/lib/workSaved";
import { learningWork } from "@/lib/pastCohort";
import { ActionError } from "./actions";
import { pastCohortRows } from "./pastCohort";
import { realDay } from "./ai";
import { getStore, loadSnapshot, type Store } from "./store";

const SEED_SCENARIOS = new Set(seedScenarioBank("1970-01-01T00:00:00Z").map((s) => s.id));

export async function workSaved(input: { actorId: string }, store: Store = getStore(), now: Date = new Date()): Promise<WorkSummary> {
  const snap = await loadSnapshot(store);
  const viewer = snap.employees.find((e) => e.id === input.actorId);
  if (!viewer) throw new ActionError("Unknown person", 404);
  if (viewer.role !== "hr") throw new ActionError("The AI work summary is for HR", 403);
  return gather(snap, viewer.id, null, store, now);
}

/** The manager's smaller card ("AI saved you ≈ X hours this week"): the same counts, for their own joiners only
 *  (proposals, checks, drafts, mentor suggestions, readiness, learning updates). Org-wide work (Ask Pravah answers,
 *  anonymous questions, new scenarios) isn't theirs, so it isn't counted. */
export async function managerWorkSaved(input: { actorId: string }, store: Store = getStore(), now: Date = new Date()): Promise<WorkSummary> {
  const snap = await loadSnapshot(store);
  const viewer = snap.employees.find((e) => e.id === input.actorId);
  if (!viewer) throw new ActionError("Unknown person", 404);
  if (viewer.role !== "manager") throw new ActionError("The manager summary is for managers", 403);
  const mine = new Set(snap.employees.filter((e) => e.role === "joiner" && e.manager_id === viewer.id).map((e) => e.id));
  return gather(snap, viewer.id, mine, store, now);
}

async function gather(snap: Awaited<ReturnType<typeof loadSnapshot>>, viewerId: string, scope: Set<string> | null, store: Store, now: Date): Promise<WorkSummary> {
  const soft = <T,>(p: Promise<T[]>) => p.catch(() => [] as T[]);
  const [nudges, events, attempts, anon, calls, scenarios, messages, drafts, plans, cohort, rewards] = await Promise.all([
    store.all<Nudge>("nudges"),
    store.all<AppEvent>("events"),
    soft(store.all<{ employee_id: string; on_date: string; submitted_at: string | null }>("quiz_attempts")),
    soft(store.all<{ status: string; created_at: string }>("anon_questions")),
    soft(store.all<WorkInput["aiCalls"][number]>("ai_calls")),
    soft(store.all<{ id: string; created_at: string }>("scenario_bank")),
    soft(store.all<AgentMessage>("agent_messages")),
    soft(store.all<{ joiner_id: string; kind: string; created_at: string; seeded: boolean }>("ai_drafts")),
    soft(store.all<{ joiner_id: string; created_at: string }>("learning_plans")),
    pastCohortRows(store),
    soft(store.all<{ joiner_id: string; kind: string; reward: number; on_date: string }>("reward_events")),
  ]);
  const [briefRows, hrmsRows, summaries, qcache] = await Promise.all([
    soft(store.all<{ kind: string; subject_id: string; on_date: string }>("ai_briefs")),
    soft(store.all<{ status: string; joiner_id: string | null; created_at: string }>("hrms_events")),
    soft(store.all<{ source: string; created_at: string }>("doc_summaries")),
    soft(store.all<{ id: string; created_at?: string }>("quiz_cache")),
  ]);
  const inScope = (id: string | null | undefined) => !scope || (!!id && scope.has(id));
  const myNudges = nudges.filter((n) => inScope(n.employee_id));
  const nudgeIds = new Set(myNudges.map((n) => n.id));
  const runBands: Record<string, Record<string, { band: string }>> = {};
  for (const m of messages)
    if (m.content?.type === "run_end" && m.content.bands) runBands[m.run_id] = Object.fromEntries(Object.entries(m.content.bands as Record<string, { band: string }>).filter(([id]) => inScope(id)));
  const employees = scope ? snap.employees.filter((e) => e.role !== "joiner" || scope.has(e.id)) : snap.employees;
  return summariseWork({
    today: snap.today,
    realToday: realDay(now),
    viewerId,
    nudges: myNudges,
    events: scope ? events.filter((e) => e.action === "agents.run" || nudgeIds.has(e.entity_id) || inScope((e.after as { employee_id?: string } | null)?.employee_id)) : events,
    quizAttempts: attempts.filter((a) => inScope(a.employee_id)).map((a) => ({ on_date: String(a.on_date).slice(0, 10), submitted_at: a.submitted_at })),
    anonQuestions: scope ? [] : anon.map((q) => ({ ...q, created_at: String(q.created_at) })),
    aiCalls: scope ? [] : calls,
    scenarios: scope ? [] : scenarios.filter((s) => !SEED_SCENARIOS.has(s.id)),
    runBands,
    drafts: drafts.filter((d) => inScope(d.joiner_id)).map((d) => ({ kind: d.kind, created_at: String(d.created_at), seeded: d.seeded })),
    learning: { ...learningWork(employees, snap.tasks, snap.today, cohort), plans: plans.filter((p) => inScope(p.joiner_id)).map((p) => ({ created_at: String(p.created_at) })) },
    rewards: rewards.filter((r) => inScope(r.joiner_id)).map((r) => ({ kind: r.kind, reward: r.reward, on_date: String(r.on_date).slice(0, 10) })),
    // Managers: their own morning briefs, and skip-level briefs they hold (their joiners' are their skip-level's work).
    extras: {
      briefs: briefRows
        .filter((b) => (!scope ? true : b.kind === "morning" ? b.subject_id === viewerId : b.kind === "skip_level" ? skipLevelOf(snap.employees.find((e) => e.id === b.subject_id) ?? { manager_id: null }) === viewerId : false))
        .map((b) => ({ kind: b.kind, on_date: String(b.on_date).slice(0, 10) })),
      hrms: scope ? hrmsRows.filter((h) => inScope(h.joiner_id)).map((h) => ({ status: h.status, created_at: String(h.created_at) })) : hrmsRows.map((h) => ({ status: h.status, created_at: String(h.created_at) })),
      overview: scope ? [] : [...summaries.filter((s) => s.source === "llm"), ...qcache.filter((q) => q.id.startsWith("doc_business@") && q.created_at)].map((o) => ({ created_at: String(o.created_at) })),
    },
  });
}

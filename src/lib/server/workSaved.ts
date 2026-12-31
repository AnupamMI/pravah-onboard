// "AI did this for you" (server, HR only): gathers the rows summariseWork counts (src/lib/workSaved.ts). Read-only.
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
  const soft = <T,>(p: Promise<T[]>) => p.catch(() => [] as T[]);
  const [nudges, events, attempts, anon, calls, scenarios, messages, drafts, plans, cohort] = await Promise.all([
    store.all<Nudge>("nudges"),
    store.all<AppEvent>("events"),
    soft(store.all<{ on_date: string; submitted_at: string | null }>("quiz_attempts")),
    soft(store.all<{ status: string; created_at: string }>("anon_questions")),
    soft(store.all<WorkInput["aiCalls"][number]>("ai_calls")),
    soft(store.all<{ id: string; created_at: string }>("scenario_bank")),
    soft(store.all<AgentMessage>("agent_messages")),
    soft(store.all<{ kind: string; created_at: string; seeded: boolean }>("ai_drafts")),
    soft(store.all<{ created_at: string }>("learning_plans")),
    pastCohortRows(store),
  ]);
  const runBands: Record<string, Record<string, { band: string }>> = {};
  for (const m of messages) if (m.content?.type === "run_end" && m.content.bands) runBands[m.run_id] = m.content.bands as Record<string, { band: string }>;
  return summariseWork({
    today: snap.today,
    realToday: realDay(now),
    viewerId: viewer.id,
    nudges,
    events,
    quizAttempts: attempts.map((a) => ({ ...a, on_date: String(a.on_date).slice(0, 10) })),
    anonQuestions: anon.map((q) => ({ ...q, created_at: String(q.created_at) })),
    aiCalls: calls,
    scenarios: scenarios.filter((s) => !SEED_SCENARIOS.has(s.id)),
    runBands,
    drafts: drafts.map((d) => ({ kind: d.kind, created_at: String(d.created_at), seeded: d.seeded })),
    learning: { ...learningWork(snap.employees, snap.tasks, snap.today, cohort), plans: plans.map((p) => ({ created_at: String(p.created_at) })) },
  });
}

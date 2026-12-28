// Arrival & relocation on the server. Relocation answers and check-in times are server only: a joiner reads and
// writes their own; HR reads department patterns (thresholded); a manager reads nothing here (they see "Arrival help
// suggested" in the queue, never times). Check-ins are SIMULATED (in real life the HRMS, e.g. Keka).
import "server-only";
import { ARRIVAL_SOURCE_LABEL, arrivalPatterns, arrivalSignal, GUIDE_LABEL, GUIDE_NOTE, GUIDE_SOURCE, needsKit, NOT_ENOUGH_ARRIVAL, relocationProblem, type ArrivalCheckin, type RelocationAnswer } from "@/lib/arrival";
import { diffDays } from "@/lib/dates";
import type { Employee } from "@/lib/types";
import { ActionError, getToday as todayOf, logEvent } from "./actions";
import { guideSource } from "./maps";
import { getStore, type Store } from "./store";

async function actorOf(store: Store, id: string): Promise<Employee> {
  const a = await store.get<Employee>("employees", id);
  if (!a) throw new ActionError("Unknown person", 404);
  return a;
}

/** The joiner's own relocation answer and kit (with the guide's source: curated or live Google Maps). */
export async function myRelocation(actorId: string, store: Store = getStore()) {
  const me = await actorOf(store, actorId);
  if (me.role !== "joiner") throw new ActionError("Only the joiner sees their relocation kit", 403);
  const answer = await store.get<RelocationAnswer>("relocations", me.id);
  const kit = needsKit(answer);
  return { answer, kit, label: GUIDE_LABEL, note: GUIDE_NOTE, guide: GUIDE_SOURCE, source: kit ? await guideSource() : null };
}

export async function saveRelocation(input: { actorId: string; current_city: string; relocating: boolean; commute_minutes?: number | null; source?: string }, store: Store = getStore()) {
  const me = await actorOf(store, input.actorId);
  if (me.role !== "joiner") throw new ActionError("Only the joiner answers this", 403);
  const problem = relocationProblem(input);
  if (problem) throw new ActionError(problem, 400);
  const row: RelocationAnswer = { id: me.id, employee_id: me.id, current_city: input.current_city.trim(), relocating: input.relocating, commute_minutes: input.commute_minutes ?? null, answered_at: new Date().toISOString() };
  await store.upsert("relocations", row as unknown as Record<string, unknown>);
  // The event says THAT they answered and whether a kit applies — not where they live.
  await logEvent(store, { actor: me.id, action: "relocation.answered", entity: "employee", entity_id: me.id, after: { kit: needsKit(row) }, source: input.source });
  return { ok: true, kit: needsKit(row) };
}

/** A joiner's own SIMULATED check-ins (weeks 1–4). Nobody else gets the times. */
export async function myArrivals(actorId: string, store: Store = getStore()) {
  const me = await actorOf(store, actorId);
  if (me.role !== "joiner") throw new ActionError("Check-in times are only shown to the joiner themselves", 403);
  const today = await todayOf(store);
  const rows = (await store.all<ArrivalCheckin>("arrival_checkins")).filter((c) => c.employee_id === me.id && c.day <= today).sort((a, b) => b.day.localeCompare(a.day));
  return { label: ARRIVAL_SOURCE_LABEL, checkins: rows.slice(0, 10).map(({ day, check_in }) => ({ day, check_in })) };
}

/** HR: per department, joiners in weeks 1–4 and how many got an arrival-help suggestion — only from 3 joiners up. */
export async function arrivalPatternsForHr(actorId: string, store: Store = getStore()) {
  const me = await actorOf(store, actorId);
  if (me.role !== "hr") throw new ActionError("Only HR sees arrival patterns", 403);
  const today = await todayOf(store);
  const [people, checkins, relocations] = await Promise.all([store.all<Employee>("employees"), store.all<ArrivalCheckin>("arrival_checkins"), store.all<RelocationAnswer>("relocations")]);
  const joiners = people.filter((p) => p.role === "joiner" && p.joining_date && diffDays(p.joining_date, today) >= 1);
  const signals = Object.fromEntries(joiners.map((j) => [j.id, arrivalSignal(j, checkins, relocations.find((r) => r.employee_id === j.id) ?? null, today)]));
  return { label: ARRIVAL_SOURCE_LABEL, notEnough: NOT_ENOUGH_ARRIVAL, departments: arrivalPatterns(joiners, signals) };
}

// Weekly pulse (server). One per joiner per simulated week; giving it again that week replaces it.
import "server-only";
import { rewardPulse } from "./learning";
import { PULSE, weekStart } from "@/lib/pulse";
import type { Employee, Pulse } from "@/lib/types";
import { ActionError, logEvent } from "./actions";
import { getStore, type Store } from "./store";

export async function submitPulse(input: { actorId: string; score: number; blocker?: string | null; help?: boolean | null; source?: string }, store: Store = getStore()) {
  const [people, clock, pulses] = await Promise.all([store.all<Employee>("employees"), store.all<{ today: string }>("app_clock"), store.all<Pulse>("pulses")]);
  const me = people.find((e) => e.id === input.actorId);
  if (!me || me.role !== "joiner") throw new ActionError("Only joiners give the weekly pulse", 403);
  const today = String(clock[0]?.today ?? "").slice(0, 10);
  if (!me.joining_date || me.joining_date > today) throw new ActionError("The weekly pulse starts on your first day", 409);
  if (!Number.isInteger(input.score) || input.score < 1 || input.score > 5) throw new ActionError("Pick one of the five faces", 400);
  const week = weekStart(today);
  const blocker = input.blocker?.trim().slice(0, PULSE.BLOCKER_MAX) || null;
  const existing = pulses.find((p) => p.employee_id === me.id && String(p.week_start).slice(0, 10) === week);
  const help = typeof input.help === "boolean" ? input.help : null;
  const row: Pulse = { id: existing?.id ?? `pl_${me.id.slice(4)}_${week.replace(/-/g, "")}`, employee_id: me.id, week_start: week, score: input.score, blocker, help, created_at: today };
  if (existing) await store.update("pulses", existing.id, { score: row.score, blocker: row.blocker, help, created_at: today });
  else await store.insert("pulses", [{ ...row }]);
  // The event carries the score only; the blocker text stays on the pulse (manager and HR see it there).
  await logEvent(store, { actor: me.id, action: "pulse.given", entity: "pulse", entity_id: row.id, after: { score: row.score, week, blocker: !!blocker }, source: input.source });
  // Outcome learning: the pulse vs the previous week's settles a pending at-risk intervention (up +1, down −1).
  const prev = pulses.filter((p) => p.employee_id === me.id && String(p.week_start).slice(0, 10) < week).sort((a, b) => String(b.week_start).localeCompare(String(a.week_start)))[0];
  await rewardPulse(store, me.id, prev?.score ?? null, row.score, today);
  return { ok: true, week };
}

// Autopilot on the server: HR's switch (HR only, checked here) and the step after each agent run that approves the
// low-risk proposals through approveNudge — the same code, transaction and events as a person's click.
// What is low risk: src/lib/autopilot.ts (rules). Never a real message: approved reminders are "sent" in the demo only.
import "server-only";
import { AUTOPILOT_ACTOR, autopilotClass } from "@/lib/autopilot";
import { canSetAutopilot } from "@/lib/permissions";
import type { AppEvent, Employee, Nudge } from "@/lib/types";
import { ActionError, getToday, logEvent } from "./actions";
import { approveNudge } from "./approvals";
import { readSettings, type Store } from "./store";

export async function autopilotOn(store: Store): Promise<boolean> {
  const [row] = await readSettings(store);
  return row?.autopilot === true;
}

/** HR switches Autopilot on or off. Anyone else: 403. Logged as an event. */
export async function setAutopilot(input: { actorId: string; on: boolean; source?: string }, store: Store) {
  const actor = (await store.all<Employee>("employees")).find((e) => e.id === input.actorId);
  if (!actor) throw new ActionError("Unknown person", 404);
  if (!canSetAutopilot(actor)) throw new ActionError("Only HR can switch Autopilot on or off", 403);
  const before = await autopilotOn(store);
  const updated_at = new Date().toISOString();
  await store.upsert("app_settings", { id: 1, autopilot: input.on, updated_by: actor.id, updated_at });
  if (before !== input.on) await logEvent(store, { actor: actor.id, action: "settings.autopilot_changed", entity: "settings", entity_id: "autopilot", before: { on: before }, after: { on: input.on }, source: input.source });
  return { on: input.on, updated_by: actor.id, updated_at };
}

/** A person already had a hand in it: edited the draft, or undid an earlier Autopilot approval. Autopilot leaves it. */
function touchedByPerson(n: Nudge, events: AppEvent[]): boolean {
  if (n.draft_source === "edited") return true;
  return events.some((e) => e.entity_id === n.id && (e.action === "nudge.edited" || e.action === "nudge.auto_approval_undone"));
}

/**
 * After an agent run, with Autopilot on: approve every open low-risk proposal in the run's scope. Each approval is its
 * own transaction through approveNudge; if a person decided first, theirs stands (409 → skipped). Idempotent: a second
 * run finds nothing open to approve, and the agents don't re-propose what was decided recently (cooldown).
 */
export async function runAutopilot(store: Store, opts: { joinerIds?: string[] } = {}): Promise<{ approved: string[]; skipped: string[] }> {
  if (!(await autopilotOn(store))) return { approved: [], skipped: [] };
  const [nudges, events, today] = await Promise.all([store.all<Nudge>("nudges"), store.all<AppEvent>("events"), getToday(store)]);
  const scope = opts.joinerIds ? new Set(opts.joinerIds) : null;
  const open = nudges.filter((n) => n.status === "proposed" && (!scope || scope.has(n.employee_id)) && (!n.created_on || n.created_on <= today) && autopilotClass(n).auto && !touchedByPerson(n, events));
  const approved: string[] = [];
  const skipped: string[] = [];
  for (const n of open) {
    try {
      await approveNudge({ actorId: AUTOPILOT_ACTOR, nudgeId: n.id, source: "autopilot" }, store, { autopilot: true });
      approved.push(n.id);
    } catch (e) {
      if (e instanceof ActionError && (e.status === 409 || e.status === 404)) skipped.push(n.id); // a person got there first
      else throw e;
    }
  }
  // The pre-joining pack: untouched welcome emails go out (simulated), logged as draft.auto_approved.
  const { autopilotDrafts } = await import("./prejoinPack");
  approved.push(...(await autopilotDrafts(store, opts)));
  return { approved, skipped };
}

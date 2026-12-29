// Pre-joining documents (server): status only, ONE atomic write with its event (409 if it changed since it was read).
// The table has no column for a number or a file, and the request schema accepts none.
import "server-only";
import { PREJOIN_LABEL, prejoinId, prejoinMove } from "@/lib/prejoin";
import type { Employee, PrejoinDoc, PrejoinKind, PrejoinStatus } from "@/lib/types";
import { ActionError, atomically, eventRow, getToday } from "./actions";
import { getStore, type Store } from "./store";

export async function setPrejoinStatus(input: { actorId: string; employeeId: string; kind: PrejoinKind; status: PrejoinStatus; expected: PrejoinStatus; source?: string }, store: Store = getStore()) {
  const [employees, today] = await Promise.all([store.all<Employee>("employees"), getToday(store)]);
  const actor = employees.find((e) => e.id === input.actorId);
  const joiner = employees.find((e) => e.id === input.employeeId && e.role === "joiner");
  if (!actor) throw new ActionError("Unknown person", 404);
  if (!joiner) throw new ActionError("Joiner not found", 404);
  const role = actor.role === "hr" ? "hr" : actor.id === joiner.id ? "joiner" : null;
  if (!role) throw new ActionError("Only the joiner and HR can update pre-joining documents", 403);
  const id = prejoinId(joiner.id, input.kind);
  const current = (await store.get<PrejoinDoc>("prejoin_documents", id))?.status ?? "not_submitted";
  if (current !== input.expected) throw new ActionError(`${PREJOIN_LABEL[input.kind]} was just updated — refreshed`, 409, true);
  if (!prejoinMove(role, current, input.status)) throw new ActionError(role === "joiner" && current === "checked" ? "HR has already checked the original" : "That change isn't allowed", 400);
  const row: PrejoinDoc | null =
    input.status === "not_submitted"
      ? null
      : { id, employee_id: joiner.id, kind: input.kind, status: input.status, submitted_on: today, checked_by: input.status === "checked" ? actor.id : null, checked_on: input.status === "checked" ? today : null };
  const event = eventRow({ actor: actor.id, action: "prejoin.document", entity: "employee", entity_id: joiner.id, before: { kind: input.kind, status: current }, after: { kind: input.kind, status: input.status }, source: input.source }, today);
  await atomically(() => store.prejoinWrite({ id, expected: current, row: row as unknown as Record<string, unknown> | null, event }), `${PREJOIN_LABEL[input.kind]} was just updated by someone else — refreshed`);
  return { id, status: input.status };
}

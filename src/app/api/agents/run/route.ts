import { z } from "zod";
import { canRunAgents } from "@/lib/permissions";
import { ActionError } from "@/lib/server/actions";
import { runAgents } from "@/lib/server/agents";
import { handle, id, source } from "@/lib/server/http";
import { getStore } from "@/lib/server/store";
import type { Employee } from "@/lib/types";

export const maxDuration = 60;

const Body = z.object({
  actorId: id,
  trigger: z.enum(["manual", "time_slider"]),
  detail: z.string().max(80).optional(),
  source,
});

export async function POST(req: Request) {
  return handle(req, Body, async (b) => {
    const store = getStore();
    const employees = await store.all<Employee>("employees");
    const actor = employees.find((e) => e.id === b.actorId);
    if (!actor) throw new ActionError("Unknown person", 404);
    if (!canRunAgents(actor)) throw new ActionError("Only managers and HR can run the agents", 403);
    // A manager's run only looks at their own joiners; HR runs over everyone.
    const joinerIds = actor.role === "manager" ? employees.filter((e) => e.role === "joiner" && e.manager_id === actor.id).map((e) => e.id) : undefined;
    return runAgents({ trigger: b.trigger, actorId: actor.id, joinerIds, detail: b.detail, source: b.source }, store);
  });
}

import { after } from "next/server";
import { z } from "zod";
import { runAgents } from "@/lib/server/agents";
import { handle, id, source } from "@/lib/server/http";
import { addJoiner } from "@/lib/server/joiners";

export const maxDuration = 60;

const Body = z.object({
  actorId: id,
  name: z.string().trim().min(2, "Name is too short").max(60).regex(/^[\p{L}][\p{L} .'-]*$/u, "Use letters, spaces, . ' -"),
  department: z.string().trim().min(2).max(40),
  designation: z.string().trim().min(2).max(60),
  managerId: id,
  buddyId: id.nullable(),
  joiningDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD"),
  startedDaysAgo: z.number().int().min(1).max(60).optional(),
  source,
});

export async function POST(req: Request) {
  return handle(req, Body, async (b) => {
    const res = await addJoiner(b);
    const first = res.joiner.name.split(" ")[0];
    // New joiner → a Coordinator run for them only (pre-joining readiness check etc.).
    after(() =>
      runAgents({
        trigger: "new_joiner",
        actorId: b.actorId,
        joinerIds: [res.joiner.id],
        detail: res.joiner.name,
        notes: [{ from: "journey", to: "coordinator", text: `Picked “${res.template.name}” for ${first} (${res.joiner.department} · ${res.joiner.designation}) — ${res.tasks} tasks created with owners and due dates.`, joiner_ids: [res.joiner.id] }],
      }).catch((e) => console.error("agent run", e)),
    );
    return res;
  });
}

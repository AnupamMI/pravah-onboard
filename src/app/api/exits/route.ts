import { after } from "next/server";
import { z } from "zod";
import { runAgents } from "@/lib/server/agents";
import { raiseExit, withdrawExit } from "@/lib/server/exits";
import { handle, id, source } from "@/lib/server/http";

export const maxDuration = 60;

const Body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("raise"),
    actorId: id,
    employeeId: id,
    kind: z.enum(["not_joining", "leaving"]),
    reason: z.enum(["offer_elsewhere", "personal", "relocation", "compensation", "other"]),
    note: z.string().max(300).nullable().optional(),
    lastDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD").nullable().optional(),
    source,
  }),
  z.object({ action: z.literal("withdraw"), actorId: id, employeeId: id, source }),
]);

export async function POST(req: Request) {
  return handle(req, Body, async (b) => {
    const res = b.action === "raise" ? await raiseExit(b) : await withdrawExit(b);
    // The Follow-up agent proposes (or closes) the exit follow-ups for this joiner. Nothing is sent without approval.
    after(() =>
      runAgents({ trigger: "exit", actorId: b.actorId, joinerIds: [b.employeeId], detail: b.action === "raise" ? (b.kind === "leaving" ? "Leaving" : "Not joining") : "Exit withdrawn" }).catch((e) => console.error("agent run", e)),
    );
    return res;
  });
}

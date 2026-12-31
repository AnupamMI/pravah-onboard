// Functional Business Overview: the source document, its 2-minute summary (made on demand, saved) and the knowledge
// check whose pass verifies the joiner's activity.
import { z } from "zod";
import { overviewView, startOverviewCheck, submitOverviewCheck } from "@/lib/server/businessOverview";
import { handle, id, source } from "@/lib/server/http";

export const maxDuration = 60;

const Body = z.object({ actorId: id, action: z.enum(["view", "summarise", "start", "submit"]), attemptId: id.optional(), answers: z.array(z.number().int().min(0).max(3).nullable()).max(10).optional(), source });

export async function POST(req: Request) {
  return handle(
    req,
    Body,
    (b) => {
      if (b.action === "start") return startOverviewCheck(b);
      if (b.action === "submit") return submitOverviewCheck({ actorId: b.actorId, attemptId: b.attemptId ?? "", answers: b.answers ?? [], source: b.source });
      return overviewView({ actorId: b.actorId, summarise: b.action === "summarise" });
    },
    { read: (b) => b.action === "view" },
  );
}

// Week-4 CEO cohort questions: joiners in the cohort ask anonymously; HR sees themes with counts (no names).
import { z } from "zod";
import { askCohort, cohortView, groupCohort } from "@/lib/server/cohort";
import { handle, id, source } from "@/lib/server/http";

const Body = z.object({ actorId: id, action: z.enum(["view", "ask", "group"]), question: z.string().max(400).optional(), source });

export async function POST(req: Request) {
  return handle(req, Body, (b) => (b.action === "ask" ? askCohort({ actorId: b.actorId, question: b.question ?? "" }) : b.action === "group" ? groupCohort(b) : cohortView(b)), { read: (b) => b.action === "view" });
}

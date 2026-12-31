// Past-cohort learning: the scoped view (patterns for HR, mentors, practice checklist, learning plan, go-live
// readiness), HR's "write the patterns in plain English", the manager's "Book shadowing session" and go-live
// decision, and the on-demand AI learning plan (+ its practice check). src/lib/server/pastCohort.ts decides who may.
import { z } from "zod";
import { handle, id, source } from "@/lib/server/http";
import { bookShadowing, decideGoLive, explainPatterns, generateLearningPlan, gradePlanCheck, learningView } from "@/lib/server/pastCohort";

export const maxDuration = 60;

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("view"), actorId: id, source }),
  z.object({ action: z.literal("explain_patterns"), actorId: id, source }),
  z.object({ action: z.literal("book_shadowing"), actorId: id, joinerId: id, mentorId: id, source }),
  z.object({ action: z.literal("go_live"), actorId: id, joinerId: id, decision: z.enum(["approve", "extend"]), days: z.number().int().min(1).max(30).optional(), source }),
  z.object({ action: z.literal("generate_plan"), actorId: id, joinerId: id, source }),
  z.object({ action: z.literal("grade_plan"), actorId: id, joinerId: id, answers: z.array(z.number().int().min(0).max(3).nullable()).max(10), source }),
]);

export async function POST(req: Request) {
  return handle(
    req,
    Body,
    async (b) => {
      switch (b.action) {
        case "view":
          return learningView(b);
        case "explain_patterns":
          return explainPatterns(b);
        case "book_shadowing":
          return bookShadowing(b);
        case "go_live":
          return decideGoLive(b);
        case "generate_plan":
          return generateLearningPlan(b);
        case "grade_plan":
          return gradePlanCheck(b);
      }
    },
    { read: (b) => b.action === "view" || b.action === "grade_plan" },
  );
}

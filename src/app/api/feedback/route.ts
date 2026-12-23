import { z } from "zod";
import { addFeedback } from "@/lib/server/actions";
import { handle, id, source } from "@/lib/server/http";

const Body = z
  .object({
    actorId: id,
    employeeId: id,
    kind: z.enum(["manager_note", "buddy_note", "day30_survey", "day90_survey"]),
    rating: z.number().int().min(1).max(5).nullable(),
    text: z.string().max(2000),
    source,
  })
  .refine((b) => b.rating !== null || b.text.trim().length > 0, { message: "Add a rating or a note" })
  .refine((b) => !b.kind.endsWith("_survey") || b.rating !== null, { message: "Surveys need a rating" });

export async function POST(req: Request) {
  return handle(req, Body, (b) => addFeedback(b));
}

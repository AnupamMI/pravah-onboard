import { after } from "next/server";
import { z } from "zod";
import { addFeedback } from "@/lib/server/actions";
import { runAgents } from "@/lib/server/agents";
import { handle, id, source } from "@/lib/server/http";

export const maxDuration = 60;

const Body = z
  .object({
    actorId: id,
    employeeId: id,
    kind: z.enum(["manager_note", "buddy_note", "day30_survey", "day90_survey", "expectations", "success_measures", "week1_checkin", "day60_survey"]),
    rating: z.number().int().min(1).max(5).nullable(),
    text: z.string().max(2000),
    answers: z.record(z.string(), z.union([z.string().max(2000), z.number(), z.null()])).nullable().optional(),
    source,
  })
  .refine((b) => b.rating !== null || b.text.trim().length > 0 || !!b.answers, { message: "Add a rating or a note" })
  .refine((b) => !(b.kind === "day30_survey" || b.kind === "day90_survey") || b.rating !== null, { message: "Surveys need a rating" })
  .refine((b) => b.kind !== "success_measures" || b.text.trim().length >= 10, { message: "Write the success measures in a sentence or two" });

export async function POST(req: Request) {
  return handle(req, Body, async (b) => {
    const res = await addFeedback(b);
    // A submitted survey can trigger the adaptive journey: a small run for that joiner only.
    // Success measures or expectations change the expectation check, which can lead to a proposal too.
    const DETAIL: Partial<Record<typeof b.kind, string>> = { day30_survey: "Day-30 survey", day90_survey: "Day-90 survey", day60_survey: "Day-60 survey", week1_checkin: "Week-1 check-in", expectations: "Expectations", success_measures: "Success measures" };
    const detail = DETAIL[b.kind];
    if (detail) after(() => runAgents({ trigger: "survey", actorId: b.actorId, joinerIds: [b.employeeId], detail }).catch((e) => console.error("agent run", e)));
    return res;
  });
}

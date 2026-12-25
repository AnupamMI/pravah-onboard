import { after } from "next/server";
import { z } from "zod";
import { handle, id, source } from "@/lib/server/http";
import { submitQuiz, upgradeTalkPrompts } from "@/lib/server/quiz";

export const maxDuration = 30;

const Body = z.object({
  actorId: id,
  attemptId: id,
  answers: z.array(z.number().int().min(0).max(3).nullable()).min(1).max(10),
  acknowledged: z.boolean().optional(),
  tabSwitches: z.number().int().min(0).max(999).optional(),
  source,
});

export async function POST(req: Request) {
  return handle(req, Body, async (b) => {
    const r = await submitQuiz(b);
    // 1:1 prompts: templates are already saved; the LLM wording replaces them after the response, if it works.
    if (r.passed) after(() => upgradeTalkPrompts(r.taskId).catch(() => undefined));
    return r;
  });
}

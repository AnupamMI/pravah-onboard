import { z } from "zod";
import { handle, id, source } from "@/lib/server/http";
import { submitQuiz } from "@/lib/server/quiz";

const Body = z.object({ actorId: id, attemptId: id, answers: z.array(z.number().int().min(0).max(3).nullable()).min(1).max(10), acknowledged: z.boolean().optional(), source });

export async function POST(req: Request) {
  return handle(req, Body, (b) => submitQuiz(b));
}

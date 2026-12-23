import { z } from "zod";
import { handle, id } from "@/lib/server/http";
import { startQuiz } from "@/lib/server/quiz";

export const maxDuration = 60; // the first attempt on a document may wait for the LLM to write its question pool

const Body = z.object({ actorId: id, taskId: id });

export async function POST(req: Request) {
  return handle(req, Body, (b) => startQuiz(b));
}

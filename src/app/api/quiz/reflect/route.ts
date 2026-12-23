import { z } from "zod";
import { handle, id, source } from "@/lib/server/http";
import { addReflection } from "@/lib/server/quiz";

const Body = z.object({ actorId: id, attemptId: id, text: z.string().max(200), source });

export async function POST(req: Request) {
  return handle(req, Body, (b) => addReflection(b));
}

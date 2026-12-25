import { z } from "zod";
import { handle, id, source } from "@/lib/server/http";
import { addReflection } from "@/lib/server/quiz";

const Body = z.object({ actorId: id, attemptId: id, text: z.string().max(200), pastes: z.number().int().min(0).max(999).optional(), source });

export async function POST(req: Request) {
  return handle(req, Body, (b) => addReflection(b));
}

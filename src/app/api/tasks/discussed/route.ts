import { z } from "zod";
import { handle, id, source } from "@/lib/server/http";
import { markDiscussed } from "@/lib/server/quiz";

const Body = z.object({ actorId: id, taskId: id, discussed: z.boolean(), source });

export async function POST(req: Request) {
  return handle(req, Body, (b) => markDiscussed(b));
}

import { z } from "zod";
import { handle, id, source } from "@/lib/server/http";
import { replyAnonymous } from "@/lib/server/anon";

const Body = z.object({ actorId: id, id, reply: z.string().min(1).max(1500), source });

export async function POST(req: Request) {
  return handle(req, Body, (b) => replyAnonymous(b));
}

import { z } from "zod";
import { handle, id, source } from "@/lib/server/http";
import { openMaterial } from "@/lib/server/quiz";

// The joiner opened a linked document (seconds = reading time, sent when it closes).
const Body = z.object({ actorId: id, docId: id, seconds: z.number().min(0).max(36_000).optional(), reachedEnd: z.boolean().optional(), source });

export async function POST(req: Request) {
  return handle(req, Body, (b) => openMaterial(b));
}

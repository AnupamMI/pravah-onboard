import { z } from "zod";
import { handle, id, source } from "@/lib/server/http";
import { submitPulse } from "@/lib/server/pulse";

const Body = z.object({ actorId: id, score: z.number().int().min(1).max(5), blocker: z.string().max(300).nullable().optional(), help: z.boolean().nullable().optional(), source });

export async function POST(req: Request) {
  return handle(req, Body, (b) => submitPulse(b));
}

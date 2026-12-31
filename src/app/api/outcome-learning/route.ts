// Outcome learning (read-only): the "How the agents learn" panel and the strategy line on each proposal.
import { z } from "zod";
import { handle, id, source } from "@/lib/server/http";
import { learningPanel } from "@/lib/server/learning";

const Body = z.object({ actorId: id, source });

export async function POST(req: Request) {
  return handle(req, Body, (b) => learningPanel(b), { read: true });
}

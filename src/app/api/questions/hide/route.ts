import { z } from "zod";
import { handle, id, source } from "@/lib/server/http";
import { hideAnonymous } from "@/lib/server/anon";

const Body = z.object({ actorId: id, id, hidden: z.boolean(), source });

export async function POST(req: Request) {
  return handle(req, Body, (b) => hideAnonymous(b));
}

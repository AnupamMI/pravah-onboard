import { z } from "zod";
import { DEMO_TODAY } from "@/data/seed";
import { setClock } from "@/lib/server/actions";
import { handle, id, source } from "@/lib/server/http";

const Body = z.object({
  actorId: id,
  // "reset" returns to the demo date the seed is designed around.
  today: z.union([z.literal("reset"), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD")]),
  source,
});

export async function POST(req: Request) {
  return handle(req, Body, (b) => setClock({ ...b, today: b.today === "reset" ? DEMO_TODAY : b.today }));
}

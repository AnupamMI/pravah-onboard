import { z } from "zod";
import { handle, id, source } from "@/lib/server/http";
import { moderateAnonymous } from "@/lib/server/anon";

// HR moderation: hide, restore, or mark as spam (held). Never public.
const Body = z.object({ actorId: id, id, action: z.enum(["hide", "restore", "spam"]), source });

export async function POST(req: Request) {
  return handle(req, Body, (b) => moderateAnonymous(b));
}

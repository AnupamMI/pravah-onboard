import { z } from "zod";
import { handle, id, source } from "@/lib/server/http";
import { removeJoiner } from "@/lib/server/joiners";

const Body = z.object({ actorId: id, source });

// POST (not DELETE) so it goes through the same JSON + zod handler as every other write.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id: employeeId } = await ctx.params;
  return handle(req, Body, (b) => removeJoiner({ ...b, employeeId }));
}

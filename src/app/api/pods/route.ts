import { requestActor } from "@/lib/server/auth/identity";
import { z } from "zod";
import { handle, id, source } from "@/lib/server/http";
import { myPodStatus, reassignPod, setPodOptOut } from "@/lib/server/pods";

export const dynamic = "force-dynamic";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("opt_out"), actorId: id, source }),
  z.object({ action: z.literal("opt_in"), actorId: id, source }),
  z.object({ action: z.literal("reassign"), actorId: id, employeeId: id, podId: z.string().min(3).max(80), source }),
]);

export async function POST(req: Request) {
  return handle(req, Body, (b) => (b.action === "reassign" ? reassignPod(b) : setPodOptOut({ actorId: b.actorId, optOut: b.action === "opt_out" })));
}

/** The caller's own opt-out status (private: only for the person asking). */
export async function GET(req: Request) {
  const as = await requestActor(req, "as");
  if (!/^[a-z0-9_]{3,64}$/.test(as)) return Response.json({ error: "as" }, { status: 400 });
  return Response.json(await myPodStatus(as));
}

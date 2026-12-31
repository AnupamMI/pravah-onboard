// "AI did this for you": HR's card (counts and hours for the last 7 days), or a manager's smaller card. Read-only.
import { z } from "zod";
import { handle, id } from "@/lib/server/http";
import { managerWorkSaved, workSaved } from "@/lib/server/workSaved";

// scope "manager": the smaller manager card (their own joiners only).
const Body = z.object({ actorId: id, scope: z.enum(["hr", "manager"]).optional() });

export async function POST(req: Request) {
  return handle(req, Body, (b) => (b.scope === "manager" ? managerWorkSaved(b) : workSaved(b)), { read: true });
}

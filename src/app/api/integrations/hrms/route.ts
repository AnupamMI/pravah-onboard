// HR's Integrations card: is the HRMS connector configured (never the secret), the latest events, and
// "Simulate new hire" (a sample event built on the server; works without the secret).
import { z } from "zod";
import { handle, id, source } from "@/lib/server/http";
import { hrmsView, simulateNewHire } from "@/lib/server/hrms";

export const maxDuration = 60;

const Body = z.object({ actorId: id, action: z.enum(["view", "simulate"]), source });

export async function POST(req: Request) {
  return handle(req, Body, (b) => (b.action === "simulate" ? simulateNewHire(b) : hrmsView(b)), { read: (b) => b.action === "view" });
}

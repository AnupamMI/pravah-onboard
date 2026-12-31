// HR's Autopilot switch (src/lib/autopilot.ts). Everyone reads it in the snapshot (/api/state); only HR changes it —
// checked on the server in setAutopilot, whatever the browser sends.
import { z } from "zod";
import { setAutopilot } from "@/lib/server/autopilot";
import { handle, id, source } from "@/lib/server/http";
import { getStore } from "@/lib/server/store";

const Body = z.object({ actorId: id, on: z.boolean(), source });

export async function POST(req: Request) {
  return handle(req, Body, (b) => setAutopilot(b, getStore()));
}

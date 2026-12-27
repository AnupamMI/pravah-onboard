import { z } from "zod";
import { updateTaskStatus } from "@/lib/server/actions";
import { handle, id, source } from "@/lib/server/http";

const status = z.enum(["not_started", "in_progress", "awaiting_verification", "completed"]);
// expectedStatus: what the person saw — if the task has changed since, nothing is written (409, the page refetches).
const Body = z.object({ actorId: id, taskId: id, status: status.exclude(["awaiting_verification"]), expectedStatus: status.optional(), source });

export async function POST(req: Request) {
  return handle(req, Body, (b) => updateTaskStatus(b));
}

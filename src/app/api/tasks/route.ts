import { z } from "zod";
import { updateTaskStatus } from "@/lib/server/actions";
import { handle, id, source } from "@/lib/server/http";

const Body = z.object({ actorId: id, taskId: id, status: z.enum(["not_started", "in_progress", "completed"]), source });

export async function POST(req: Request) {
  return handle(req, Body, (b) => updateTaskStatus(b));
}

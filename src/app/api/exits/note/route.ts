import { z } from "zod";
import { exitNote } from "@/lib/server/exits";
import { handle, id } from "@/lib/server/http";

// POST so the ids go through the same zod handler; HR or the joiner's manager only (checked in exitNote).
export async function POST(req: Request) {
  return handle(req, z.object({ actorId: id, employeeId: id }), (b) => exitNote(b));
}

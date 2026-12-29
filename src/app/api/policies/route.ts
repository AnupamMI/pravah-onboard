import { z } from "zod";
import { acknowledgePolicy, publishPolicyVersion } from "@/lib/server/policies";
import { handle, id, source } from "@/lib/server/http";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("publish"), actorId: id, docId: id, note: z.string().min(3).max(300), source }),
  z.object({ action: z.literal("acknowledge"), actorId: id, taskId: id, source }),
]);

// HR publishes a new policy version (re-acknowledgement tasks follow in the same write); a joiner acknowledges theirs.
export async function POST(req: Request) {
  return handle(req, Body, async (b) => (b.action === "publish" ? publishPolicyVersion(b) : acknowledgePolicy(b)));
}
